// The numbers LiveKit's inbound trunk ("linedesk-inbound", made once per install by the agent's setup-sip) accepts
// calls to: exactly the connected numbers (phone_numbers, every workspace and carrier account). LiveKit refuses a
// call to any other number, so the API writes the list
// - after phoneNumber.setup and phoneNumber.release commit (the number takes calls when the command answers),
// - when it starts and every SYNC_EVERY_MS, so a write that failed (LiveKit down, a deploy) or a number that went
//   another way (a workspace deleted) is put right, and a failed write is tried again after RETRY_MS.
// Only the numbers: the trunk's allowed source addresses (the carriers' signaling addresses), the SIP headers it
// passes and the call length stay setup-sip's. Without the trunk nothing is written (setup-sip makes it). The list
// is never written empty: LiveKit would leave it as it is (`set`) or accept every number (`clear`).
// Writes never overlap: one at a time in a process (a request while one runs makes one more run after it) and
// under an advisory lock across processes (old and new API during a deploy); each reads the numbers under the
// lock, so the last write carries every committed change.
import { phone_numbers, type Tx } from '@linedesk/db'
import { asc, sql } from 'drizzle-orm'
import { db } from './db.ts'
import { sipCredentialsOf, SIP_TRUNK_PREFIX, sipTrunkBody, sipTrunkName } from './sip-trunk.ts'
import { LivekitError, livekitSip, type TrunkInfo } from './transfer-trunk.ts'

/** The trunk's name, as in apps/agent/src/sip-trunks.ts (INBOUND_TRUNK_NAME). */
export const INBOUND_TRUNK_NAME = 'linedesk-inbound'
/** The voice agent's name in a dispatch rule, as AGENT_NAME in apps/agent/src/env.ts. */
const AGENT_NAME = 'linedesk'
export const SYNC_EVERY_MS = 5 * 60_000
/** Waits before the next tries after a failed write; then the periodic sync. */
export const RETRY_MS = [15_000, 60_000]

type Env = Record<string, string | undefined>
export type InboundSyncDeps = { env?: Env; fetch?: typeof fetch }

export type InboundSyncResult =
  | { status: 'off' | 'none' | 'missing' | 'no-numbers' | 'unchanged' }
  | { status: 'updated'; added: string[]; removed: string[] }

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(n => b.includes(n))

/**
 * Writes the connected numbers to LiveKit once: the install's trunk gets the numbers carriers deliver, and each
 * workspace with an own phone system gets its own trunk (sip-trunk.ts). Throws when LiveKit or the database fails.
 */
export async function syncInboundTrunk(deps: InboundSyncDeps = {}): Promise<InboundSyncResult> {
  const sip = livekitSip(deps.env, deps.fetch)
  if (!sip) return { status: 'off' }
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`livekit-trunk:${INBOUND_TRUNK_NAME}`}))`)
    const rows = await tx
      .selectDistinct({
        e164: phone_numbers.e164,
        workspace_id: phone_numbers.workspace_id,
        account: phone_numbers.carrier_account,
      })
      .from(phone_numbers)
      .orderBy(asc(phone_numbers.e164))
    // A number of a workspace's own phone system is on that workspace's trunk only: LiveKit refuses a number on two.
    const numbers = rows.filter(row => row.account !== 'sip').map(row => row.e164)
    const own = new Map<string, string[]>()
    for (const row of rows.filter(row => row.account === 'sip'))
      own.set(row.workspace_id, [...(own.get(row.workspace_id) ?? []), row.e164])
    const all = await sip.inboundTrunks()
    // First every own trunk lets go of what is no longer its own, so the number is free for the trunk that gets it.
    const { kept, deleted } = await shrinkOwnTrunks(sip, all, own)
    const result = await writeInstallTrunk(
      sip,
      all.filter(trunk => trunk.name === INBOUND_TRUNK_NAME),
      numbers,
    )
    const { ids: ownIds, failed } = await writeOwnTrunks(sip, tx, kept, own, deps.env)
    const installIds = all.filter(trunk => trunk.name === INBOUND_TRUNK_NAME).map(trunk => trunk.sipTrunkId)
    await bindDispatchRule(sip, installIds, ownIds, deleted)
    if (failed) throw failed
    return result
  })
}

type Sip = NonNullable<ReturnType<typeof livekitSip>>

/** The install's trunk: exactly `numbers`. Never written empty (LiveKit would keep the list, or take every number). */
async function writeInstallTrunk(sip: Sip, trunks: TrunkInfo[], numbers: string[]): Promise<InboundSyncResult> {
  // No carrier number and no trunk: an install that takes calls only from workspaces' own phone systems. Nothing to say.
  if (!trunks.length && !numbers.length) return { status: 'none' }
  if (!trunks.length) return { status: 'missing' }
  if (!numbers.length) return { status: 'no-numbers' }
  const added = new Set<string>()
  const removed = new Set<string>()
  for (const trunk of trunks) {
    const current = trunk.numbers ?? []
    if (sameSet(current, numbers)) continue
    await sip.setInboundNumbers(trunk.sipTrunkId, numbers)
    for (const n of numbers) if (!current.includes(n)) added.add(n)
    for (const n of current) if (!numbers.includes(n)) removed.add(n)
  }
  if (!added.size && !removed.size) return { status: 'unchanged' }
  return { status: 'updated', added: [...added], removed: [...removed] }
}

/**
 * Own trunks ("linedesk-sip-<workspace id>") give up the numbers that are not theirs any more: a trunk without any
 * is deleted (a trunk without numbers would take calls to every number), a second trunk of a workspace too.
 * Returns the trunks that stay, by workspace, with the numbers they hold now, and the ids of the deleted ones.
 */
async function shrinkOwnTrunks(sip: Sip, all: TrunkInfo[], own: Map<string, string[]>) {
  const kept = new Map<string, TrunkInfo>()
  const deleted: string[] = []
  for (const trunk of all.filter(trunk => trunk.name.startsWith(SIP_TRUNK_PREFIX))) {
    const workspaceId = trunk.name.slice(SIP_TRUNK_PREFIX.length)
    const still = (trunk.numbers ?? []).filter(n => own.get(workspaceId)?.includes(n))
    if (!still.length || kept.has(workspaceId)) {
      await sip.deleteTrunk(trunk.sipTrunkId)
      deleted.push(trunk.sipTrunkId)
      console.log(`inbound trunk "${trunk.name}" removed: ${(trunk.numbers ?? []).join(', ') || 'no numbers'}`)
      continue
    }
    if (still.length !== (trunk.numbers ?? []).length) await sip.setInboundNumbers(trunk.sipTrunkId, still)
    kept.set(workspaceId, { ...trunk, numbers: still })
  }
  return { kept, deleted }
}

/**
 * Each workspace with numbers of its own phone system has one trunk with exactly those numbers and its stored user
 * name and password. A trunk whose credentials are not the stored ones (a new password) is replaced in place.
 * A workspace whose credentials cannot be read keeps the trunk it has. Returns the ids of the own trunks and the
 * first failure, if any.
 */
async function writeOwnTrunks(sip: Sip, tx: Tx, kept: Map<string, TrunkInfo>, own: Map<string, string[]>, env?: Env) {
  const credentials = await sipCredentialsOf(tx, [...own.keys()])
  const ids: string[] = []
  let failed: unknown = null
  for (const [workspaceId, numbers] of own) {
    const trunk = kept.get(workspaceId)
    const stored = credentials.get(workspaceId)
    if (!stored) {
      if (trunk) ids.push(trunk.sipTrunkId)
      else
        console.warn(
          `ALERT inbound trunk: ${sipTrunkName(workspaceId)} has numbers but no readable credentials; its calls are refused`,
        )
      continue
    }
    const body = sipTrunkBody(workspaceId, numbers, stored, env)
    if (trunk) ids.push(trunk.sipTrunkId)
    // One workspace's trunk that LiveKit refuses (a number still on another trunk) never keeps the others from
    // theirs: the first failure is thrown after all of them and the dispatch rule are written, so it is logged and tried again.
    try {
      if (!trunk) {
        ids.push(await sip.createInboundTrunk(body))
        console.log(`inbound trunk "${body.name}": added ${numbers.join(', ')}`)
      } else if (trunk.metadata !== body.metadata || trunk.authUsername !== body.authUsername) {
        await sip.replaceInboundTrunk(trunk.sipTrunkId, body)
        console.log(`inbound trunk "${body.name}": written again (new credentials or settings)`)
      } else if (!sameSet(trunk.numbers ?? [], numbers)) {
        await sip.setInboundNumbers(trunk.sipTrunkId, numbers)
        console.log(`inbound trunk "${body.name}": now ${numbers.join(', ')}`)
      }
    } catch (e) {
      failed ??= e
    }
  }
  return { ids, failed }
}

/**
 * The install's dispatch rule (made by setup-sip, bound to the install's trunk) takes calls from the own trunks too.
 * Only a rule that is bound to trunks is written: one bound to none takes every trunk's calls already. Without a
 * rule (an install that has no carrier and never ran setup-sip) it is made here, bound to the trunks there are.
 */
async function bindDispatchRule(sip: Sip, installIds: string[], ownIds: string[], deleted: string[]) {
  // Asked only when there is an own trunk to bind or to take off: an install without one never reads its rules.
  if (!ownIds.length && !deleted.length) return
  const rules = (await sip.dispatchRules()).filter(rule => rule.name === INBOUND_TRUNK_NAME)
  // An install without a carrier never ran setup-sip, so it has no rule: made here, for the own trunks, exactly as
  // setup-sip makes it (which replaces it, own trunks included, once the operator adds a carrier).
  if (!rules.length && ownIds.length) {
    await sip.createDispatchRule(INBOUND_TRUNK_NAME, [...installIds, ...ownIds], AGENT_NAME)
    console.log(`dispatch rule "${INBOUND_TRUNK_NAME}" made for ${ownIds.length} own phone system trunk(s)`)
  }
  for (const rule of rules) {
    if (!rule.trunkIds.length) continue
    // Other trunks the rule names stay (an operator's own addition); only the own trunks just deleted go.
    const wanted = [...new Set([...rule.trunkIds.filter(id => !deleted.includes(id)), ...installIds, ...ownIds])]
    if (!sameSet(rule.trunkIds, wanted)) await sip.setDispatchRuleTrunks(rule.id, wanted)
  }
}

/** The error for the log; a LiveKit refusal with its Twirp code and message (never the request or a credential). */
function message(e: unknown) {
  if (e instanceof LivekitError && e.reason) return `${e.message} (${e.reason})`
  return e instanceof Error ? e.message : String(e)
}

/** What a sync leaves in the log; a state that stays (no trunk, no numbers) is logged once, not every few minutes. */
let lastNotice: string | null = null
function report(result: InboundSyncResult) {
  let notice: string | null = null
  if (result.status === 'missing')
    notice = `WARNING inbound trunk: LiveKit has no "${INBOUND_TRUNK_NAME}" trunk, so no call reaches an assistant; run setup-sip once`
  else if (result.status === 'no-numbers')
    notice = `inbound trunk: no number is connected; "${INBOUND_TRUNK_NAME}" keeps the numbers it has`
  else if (result.status === 'updated') {
    const parts = [
      result.added.length ? `added ${result.added.join(', ')}` : '',
      result.removed.length ? `removed ${result.removed.join(', ')}` : '',
    ]
    console.log(`inbound trunk "${INBOUND_TRUNK_NAME}": ${parts.filter(Boolean).join('; ')}`)
  }
  if (notice && notice !== lastNotice) console.warn(notice)
  lastNotice = notice
}

let waiting: Promise<InboundSyncResult | null> | null = null
let chain: Promise<unknown> = Promise.resolve()
let failures = 0
let retry: ReturnType<typeof setTimeout> | null = null

/**
 * Asks for a sync that starts after this call: joins the one waiting to start, else queues one behind the one
 * running. Never throws: a failure is logged (ALERT) and tried again after RETRY_MS. Resolves with the result,
 * null when it failed.
 */
export function requestInboundTrunkSync(deps: InboundSyncDeps = {}): Promise<InboundSyncResult | null> {
  if (waiting) return waiting
  const run = chain.then(async () => {
    waiting = null
    try {
      const result = await syncInboundTrunk(deps)
      failures = 0
      report(result)
      return result
    } catch (e) {
      console.error(`ALERT inbound trunk: the numbers of "${INBOUND_TRUNK_NAME}" were not updated: ${message(e)}`)
      const wait = RETRY_MS[failures++]
      if (wait !== undefined && !retry) {
        retry = setTimeout(() => {
          retry = null
          void requestInboundTrunkSync(deps)
        }, wait)
        retry.unref()
      }
      return null
    }
  })
  waiting = run
  chain = run
  return run
}

/** At the API's start: a sync now and every SYNC_EVERY_MS. Returns a stop function. */
export function startInboundTrunkSync(deps: InboundSyncDeps = {}) {
  void requestInboundTrunkSync(deps)
  const timer = setInterval(() => void requestInboundTrunkSync(deps), SYNC_EVERY_MS)
  timer.unref()
  return () => clearInterval(timer)
}
