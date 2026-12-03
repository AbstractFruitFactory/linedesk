// "If not reached, try again" for outbound AI calls (call.dial `retry`, LIN-873). call.dial with `retry` opens a chain
// (outbound_retries) for the room it dialled. When that call ends without reaching the person (call.finish with
// `notReached`: no answer, busy, failed to connect, or a voicemail), the next try is queued in the same transaction as
// a pg-boss job (OUTBOUND_RETRY) that starts after the delay: it survives restarts and runs in any API process. The job
// makes the same checks as a new call.dial (outbound calls on, the domestic rule, the outbound countries, the dial
// limits) and dials again; a refused try ends the chain, with the reason on it. A try never rings between 21:00 and 08:00 in the
// workspace's time zone: it moves to 08:00. call.cancelRetry stops the tries still to come.
import {
  type OutboundRetryView,
  parseRetryDelay,
  RETRY_QUIET_FROM_HOUR,
  RETRY_QUIET_UNTIL_HOUR,
  retryDelayMinutes,
} from '@linedesk/actions'
import { addDays, localDate, zonedTimeToInstant } from '@linedesk/calendar'
import { type Call, calls, outbound_retries, type Tx, workspace_settings } from '@linedesk/db'
import { and, eq, inArray } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import { fromDrizzle } from 'pg-boss'
import { db } from './db.ts'
import { Reject } from './handler-context.ts'
import { OUTBOUND_RETRY, queueForSend, type RetryJob } from './jobs.ts'
import type { DialInput, DialResult } from './outbound-call.ts'

const QUIET_FROM_HOUR = RETRY_QUIET_FROM_HOUR
const QUIET_UNTIL_HOUR = RETRY_QUIET_UNTIL_HOUR

type Chain = typeof outbound_retries.$inferSelect

const hourFormats = new Map<string, Intl.DateTimeFormat>()
/** The wall-clock hour and minute in `timeZone` at `instant`. */
function localClock(instant: number, timeZone: string): { hour: number; minute: number } {
  let format = hourFormats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
    hourFormats.set(timeZone, format)
  }
  const part = (type: string) => Number(format.formatToParts(instant).find(p => p.type === type)?.value ?? 0)
  return { hour: part('hour'), minute: part('minute') }
}

/** A time zone Intl knows, else UTC (a stored zone is always one; this only guards the job). */
function knownZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch {
    return 'UTC'
  }
}

/** `instant`, or 08:00 after it when it falls in the quiet hours (21:00 to 08:00 in `timeZone`). */
export function outOfQuietHours(instant: number, timeZone: string): number {
  const zone = knownZone(timeZone)
  const { hour } = localClock(instant, zone)
  const until = `${String(QUIET_UNTIL_HOUR).padStart(2, '0')}:00`
  if (hour >= QUIET_FROM_HOUR) return zonedTimeToInstant(addDays(localDate(instant, zone), 1), until, zone)
  if (hour < QUIET_UNTIL_HOUR) return zonedTimeToInstant(localDate(instant, zone), until, zone)
  return instant
}

/**
 * When the try after `delay` rings: minutes and hours after `endedAt` (the try that did not reach the person); `Nd` N
 * days after it, at the time of day the first call was dialled (`firstAt`). Never in the quiet hours.
 */
export function retryAt(
  delay: string,
  { endedAt, firstAt, timeZone }: { endedAt: number; firstAt: number; timeZone: string },
) {
  const parsed = parseRetryDelay(delay)
  if (!parsed) throw new RangeError(`not a retry delay: ${delay}`)
  const zone = knownZone(timeZone)
  let at: number
  if (parsed.unit === 'd') {
    const { hour, minute } = localClock(firstAt, zone)
    const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    at = zonedTimeToInstant(addDays(localDate(endedAt, zone), parsed.amount), time, zone)
  } else at = endedAt + retryDelayMinutes(parsed) * 60_000
  return outOfQuietHours(at, zone)
}

async function workspaceZone(tx: Tx, workspaceId: string): Promise<string> {
  const [row] = await tx
    .select({ timezone: workspace_settings.timezone })
    .from(workspace_settings)
    .where(eq(workspace_settings.workspace_id, workspaceId))
  return row?.timezone ?? 'UTC'
}

/** A new outbound call's LiveKit room: one room is one call. */
export const outboundRoom = () => `outbound-${crypto.randomUUID()}`

const newChainId = () => `ocr_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`

/** Opens the chain of a call.dial with `retry`, in its transaction: the first try is the call just dialled. */
export async function openRetryChain(tx: Tx, workspaceId: string, dialled: DialResult, input: DialInput) {
  if (!input.retry?.length) return null
  const [chain] = await tx
    .insert(outbound_retries)
    .values({
      id: newChainId(),
      workspace_id: workspaceId,
      // The same assistant and number on every try.
      dial: {
        to: dialled.to,
        goal: input.goal,
        first_sentence: input.first_sentence,
        ...(input.language ? { language: input.language } : {}),
        assistantId: dialled.assistantId,
      },
      delays: input.retry,
      room: dialled.room,
    })
    .returning()
  return chain!
}

async function chainOfRoom(tx: Tx, workspaceId: string, room: string | null, lock = false): Promise<Chain | null> {
  if (!room) return null
  const query = tx
    .select()
    .from(outbound_retries)
    .where(and(eq(outbound_retries.workspace_id, workspaceId), eq(outbound_retries.room, room)))
  const [chain] = lock ? await query.for('update') : await query
  return chain ?? null
}

/** The call of a try just registered (call.startOutbound) joins its chain; null when the room has none. */
export async function linkRetryCall(tx: Tx, workspaceId: string, room: string, callId: string): Promise<Call | null> {
  const chain = await chainOfRoom(tx, workspaceId, room)
  if (!chain) return null
  const [call] = await tx
    .update(calls)
    .set({ retry_chain_id: chain.id, retry_attempt: chain.attempt })
    .where(and(eq(calls.id, callId), eq(calls.workspace_id, workspaceId)))
    .returning()
  return call ?? null
}

/** Why an outbound call did not reach the person (call.finish `notReachedReason`). */
export type NotReached = { notReached: boolean; reason?: 'busy' | 'noAnswer' | 'declined' | 'failed' | 'voicemail' }

/**
 * After an outbound call's first finish (call.finish): a try of its chain that did not reach the person queues the
 * next one; a call the person declined (SIP 603) ends the tries and says so (`declined`); any other end closes the chain. Only the try made last counts, and only while it is `calling`, so a
 * second end of the same call (or a late one of an earlier try) queues nothing. The changed call, or null.
 */
export async function afterOutboundCallEnded(
  tx: Tx,
  call: Call,
  { notReached, reason }: NotReached,
  now: string,
): Promise<Call | null> {
  if (call.direction !== 'out' || call.source !== 'phone') return null
  const chain = await chainOfRoom(tx, call.workspace_id, call.room, true)
  if (chain?.state !== 'calling') return null
  const [next, ...rest] = chain.delays
  const link = { retry_chain_id: chain.id, retry_attempt: chain.attempt }
  // The person rejected the call: no more tries, and the call says why (only when tries were left).
  if (notReached && reason === 'declined' && next) {
    await tx
      .update(outbound_retries)
      .set({ state: 'declined', dial: null, delays: [], next_at: null })
      .where(eq(outbound_retries.id, chain.id))
    const [declined] = await tx
      .update(calls)
      .set({ ...link, retry_state: 'declined', retry_next_at: null })
      .where(eq(calls.id, call.id))
      .returning()
    return declined ?? null
  }
  if (!notReached || !next || !chain.dial) {
    await tx
      .update(outbound_retries)
      .set({ state: 'done', dial: null, delays: [], next_at: null })
      .where(eq(outbound_retries.id, chain.id))
    const [linked] = await tx.update(calls).set(link).where(eq(calls.id, call.id)).returning()
    return linked ?? null
  }
  const at = retryAt(next, {
    endedAt: Date.parse(call.ended_at ?? now),
    firstAt: Date.parse(chain.created_at),
    timeZone: await workspaceZone(tx, call.workspace_id),
  })
  const nextAt = new Date(at).toISOString()
  await tx
    .update(outbound_retries)
    .set({ state: 'scheduled', delays: rest, next_at: nextAt })
    .where(eq(outbound_retries.id, chain.id))
  const [updated] = await tx
    .update(calls)
    .set({ ...link, retry_state: 'scheduled', retry_next_at: nextAt })
    .where(eq(calls.id, call.id))
    .returning()
  await queueRetry(tx, { chainId: chain.id, attempt: chain.attempt + 1, workspaceId: call.workspace_id }, at, now)
  return updated ?? null
}

/** Queues a try in the caller's transaction: it exists only if the chain's change commits. One job per try. */
async function queueRetry(tx: Tx, job: RetryJob, at: number, now: string) {
  await (await queueForSend())?.send(OUTBOUND_RETRY, job, {
    db: fromDrizzle(tx, sql),
    singletonKey: `${job.chainId}:${job.attempt}`,
    startAfter: Math.max(0, Math.ceil((at - Date.parse(now)) / 1000)),
  })
}

/** The call of the chain whose next try waits, back to no try after it (`state` null) or to why none comes. */
async function settleWaitingCall(tx: Tx, chain: Chain, state: 'cancelled' | 'refused' | null) {
  return tx
    .update(calls)
    .set({ retry_state: state, retry_next_at: null })
    .where(
      and(
        eq(calls.workspace_id, chain.workspace_id),
        eq(calls.retry_chain_id, chain.id),
        eq(calls.retry_state, 'scheduled'),
      ),
    )
    .returning()
}

type RunDeps = {
  /** Dials like call.dial into `room` (outbound-call.ts startDial); a Reject is a refused try. */
  dial: (workspaceId: string, input: DialInput, room: string) => Promise<DialResult>
  now?: () => number
}

export type RetryRun = 'dialled' | 'skipped' | 'moved' | 'refused'

/**
 * The OUTBOUND_RETRY job: the next try of a chain, unless it was cancelled, refused or made already. A try that comes
 * up in the quiet hours (a queue that ran late) moves to 08:00. The try is claimed before it dials, so a second run
 * never rings twice; a dial that fails is not tried again (it may have rung), it ends the chain with the reason.
 */
export async function runOutboundRetry(job: RetryJob, { dial, now = Date.now }: RunDeps): Promise<RetryRun> {
  const claimed = await db.transaction(async tx => {
    const [chain] = await tx.select().from(outbound_retries).where(eq(outbound_retries.id, job.chainId)).for('update')
    if (chain?.state !== 'scheduled' || chain.attempt + 1 !== job.attempt || !chain.dial) return 'skipped' as const
    const at = now()
    const allowed = outOfQuietHours(at, await workspaceZone(tx, chain.workspace_id))
    if (allowed > at) {
      const nextAt = new Date(allowed).toISOString()
      await tx.update(outbound_retries).set({ next_at: nextAt }).where(eq(outbound_retries.id, chain.id))
      await tx
        .update(calls)
        .set({ retry_next_at: nextAt })
        .where(and(eq(calls.retry_chain_id, chain.id), eq(calls.retry_state, 'scheduled')))
      // A new job for the same try: this one is finishing, so its singleton key is free once it completes.
      await (await queueForSend())?.send(OUTBOUND_RETRY, job, {
        db: fromDrizzle(tx, sql),
        startAfter: Math.ceil((allowed - at) / 1000),
      })
      return 'moved' as const
    }
    // Claimed, with the room it rings in (so its call joins the chain however soon the agent registers it): the next
    // run of this job finds it `calling` and skips. A cancel from now on stops only later tries.
    const [updated] = await tx
      .update(outbound_retries)
      .set({ state: 'calling', attempt: job.attempt, next_at: null, room: outboundRoom() })
      .where(eq(outbound_retries.id, chain.id))
      .returning()
    await settleWaitingCall(tx, chain, null)
    return updated!
  })
  if (typeof claimed === 'string') return claimed
  const dialInput = claimed.dial!
  try {
    await dial(
      claimed.workspace_id,
      {
        to: dialInput.to,
        goal: dialInput.goal,
        first_sentence: dialInput.first_sentence,
        ...(dialInput.language ? { language: dialInput.language as DialInput['language'] } : {}),
        ...(dialInput.assistantId ? { assistantId: dialInput.assistantId } : {}),
      },
      claimed.room,
    )
    return 'dialled'
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (!(error instanceof Reject)) console.error(`outbound retry ${claimed.id}: try ${job.attempt} failed:`, error)
    await refuseChain(claimed, reason)
    return 'refused'
  }
}

/** A try that was refused ends the chain; the call before it says so (`refused`), the chain keeps the reason. */
async function refuseChain(chain: Chain, reason: string) {
  await db.transaction(async tx => {
    await tx
      .update(outbound_retries)
      .set({ state: 'refused', refusal: reason, dial: null, delays: [], next_at: null })
      .where(eq(outbound_retries.id, chain.id))
    // The call before this try: the one with the highest attempt that ended.
    const [last] = await tx
      .select({ id: calls.id })
      .from(calls)
      .where(and(eq(calls.workspace_id, chain.workspace_id), eq(calls.retry_chain_id, chain.id)))
      .orderBy(sql`${calls.retry_attempt} desc nulls last`)
      .limit(1)
    if (last) await tx.update(calls).set({ retry_state: 'refused', retry_next_at: null }).where(eq(calls.id, last.id))
  })
}

/**
 * call.cancelRetry: the tries still to come of the call's chain are stopped. A try ringing now goes on (its call is
 * not changed). `cancelled`: a try was waiting or still to come.
 */
export async function cancelRetry(tx: Tx, workspaceId: string, callId: string) {
  const [call] = await tx
    .select({ chainId: calls.retry_chain_id, room: calls.room, direction: calls.direction })
    .from(calls)
    .where(and(eq(calls.id, callId), eq(calls.workspace_id, workspaceId)))
  if (!call) throw Reject.t('server.api.callNotFound')
  const chain = call.chainId
    ? ((
        await tx
          .select()
          .from(outbound_retries)
          .where(and(eq(outbound_retries.id, call.chainId), eq(outbound_retries.workspace_id, workspaceId)))
          .for('update')
      )[0] ?? null)
    : await chainOfRoom(tx, workspaceId, call.room, true)
  // Something to stop: a try that waits, or tries still to come after the one ringing now.
  const pending = chain?.state === 'scheduled' || (chain?.state === 'calling' && chain.delays.length > 0)
  if (!chain || !pending) return { rows: {}, data: { cancelled: false } }
  await tx
    .update(outbound_retries)
    .set({ state: 'cancelled', dial: null, delays: [], next_at: null })
    .where(eq(outbound_retries.id, chain.id))
  const changed = await settleWaitingCall(tx, chain, 'cancelled')
  return { rows: changed.length ? { calls: changed } : {}, data: { cancelled: true } }
}

/** `retry` of calls_get and calls_list: for each outbound call of a chain, how its tries stand. */
export async function retryViews(
  tx: Tx,
  workspaceId: string,
  rows: Pick<Call, 'id' | 'retry_chain_id' | 'retry_attempt' | 'retry_state' | 'retry_next_at'>[],
): Promise<Map<string, OutboundRetryView>> {
  const ids = [...new Set(rows.map(r => r.retry_chain_id).filter((id): id is string => !!id))]
  const views = new Map<string, OutboundRetryView>()
  if (!ids.length) return views
  const chains = new Map(
    (
      await tx
        .select()
        .from(outbound_retries)
        .where(and(eq(outbound_retries.workspace_id, workspaceId), inArray(outbound_retries.id, ids)))
    ).map(c => [c.id, c]),
  )
  for (const row of rows) {
    const chain = row.retry_chain_id ? chains.get(row.retry_chain_id) : undefined
    if (!chain) continue
    // The try made last, or the call before a try that waits, was cancelled or was refused: the chain's state is its.
    const latest = row.retry_attempt === chain.attempt || row.retry_state !== null
    views.set(row.id, {
      attempt: row.retry_attempt ?? 1,
      state: latest ? chain.state : 'done',
      next_at: row.retry_state === 'scheduled' ? row.retry_next_at : null,
      remaining: latest ? chain.delays.length + (chain.state === 'scheduled' ? 1 : 0) : 0,
      ...(latest && chain.state === 'refused' && chain.refusal ? { refusal: chain.refusal } : {}),
    })
  }
  return views
}
