// "If not reached, try again" (call.dial `retry`, LIN-873): a call that does not reach the person queues the next
// try as a delayed job; the job checks it like a new call.dial, never rings at night, and stops when cancelled.
import { calls, outbound_retries, workspace_settings } from '@linedesk/db'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '../src/db.ts'
import { OUTBOUND_RETRY, setJobQueue } from '../src/jobs.ts'
import { type DialInput, startDial } from '../src/outbound-call.ts'
import { outOfQuietHours, retryAt, retryViews, runOutboundRetry } from '../src/outbound-retry.ts'
import { act, addMember, agent, createWorkspace, randomNumber, type Workspace } from './helpers.ts'

const LIVEKIT = {
  LIVEKIT_URL: 'ws://livekit.internal:7880',
  LIVEKIT_API_KEY: 'test-key',
  LIVEKIT_API_SECRET: 'test-secret-test-secret-test-secret',
}
const saved = { ...process.env }
const realFetch = globalThis.fetch
/** The rooms the API dispatched the agent to. */
const dispatched: string[] = []

const LA = 'America/Los_Angeles'
const goal = 'Ask whether the appointment on Monday at 9 still suits them.'
const firstSentence = 'Hello, this is Maya from Brightwater Plumbing.'

let queued: { name: string; data: Record<string, unknown>; options: Record<string, unknown> }[] = []
beforeEach(() => {
  queued = []
  setJobQueue({
    send: async (name: string, data: Record<string, unknown>, options: Record<string, unknown>) => {
      queued.push({ name, data, options })
      return 'job'
    },
  } as never)
})
afterEach(() => setJobQueue(null))

beforeAll(() => {
  Object.assign(process.env, LIVEKIT)
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).startsWith('http://livekit.internal:7880/')) {
      dispatched.push(JSON.parse(String(init?.body)).room)
      return new Response('{}', { status: 200 })
    }
    return realFetch(url, init)
  })
})
afterAll(() => {
  vi.restoreAllMocks()
  process.env = saved
})

/** A workspace with outbound calls on, in Los Angeles (each test its own: the dial limits count per workspace). */
async function outboundWorkspace(): Promise<Workspace> {
  const ws = await createWorkspace('Brightwater Plumbing & Heating')
  await db
    .update(workspace_settings)
    .set({ outbound_calls_enabled: true, timezone: LA })
    .where(eq(workspace_settings.workspace_id, ws.id))
  return ws
}

/** call.dial with `retry`, then the agent registers the call: the call row of the first try. */
async function dialWithRetry(ws: Workspace, retry: string[]) {
  const to = randomNumber()
  const dialled = await act(ws.owner, 'call.dial', { to, goal, first_sentence: firstSentence, retry })
  expect(dialled.status).toBe(200)
  return { ...(await register(ws, dialled.body.data.room, to)), to }
}

async function register(ws: Workspace, room: string, to: string) {
  const started = await act(agent(ws.id), 'call.startOutbound', { room, assistantId: ws.assistant.id, to })
  expect(started.status).toBe(200)
  return { room, callId: started.body.data.callId as string }
}

const callRow = async (id: string) => (await db.select().from(calls).where(eq(calls.id, id)))[0]!
const chainOf = async (room: string) =>
  (await db.select().from(outbound_retries).where(eq(outbound_retries.room, room)))[0]
const retryJobs = () => queued.filter(j => j.name === OUTBOUND_RETRY)

/** Runs the job of `call`'s next try with the real checks of call.dial (dispatch to the fake LiveKit). */
const runJob = (job: (typeof queued)[number], now?: () => number) =>
  runOutboundRetry(job.data as never, {
    dial: (workspaceId: string, input: DialInput, room: string) => startDial(workspaceId, input, room),
    ...(now ? { now } : {}),
  })

describe('when the next try rings', () => {
  // 2026-11-30 is a Monday; Los Angeles is UTC-8 then.
  const at = (local: string) => Date.parse(`2026-11-30T${local}:00-08:00`)

  test('minutes and hours after the try ended; days at the time of day of the first call', () => {
    const endedAt = at('10:05')
    const firstAt = at('09:30')
    expect(retryAt('10m', { endedAt, firstAt, timeZone: LA })).toBe(at('10:15'))
    expect(retryAt('1h', { endedAt, firstAt, timeZone: LA })).toBe(at('11:05'))
    expect(retryAt('1d', { endedAt, firstAt, timeZone: LA })).toBe(Date.parse('2026-12-01T09:30:00-08:00'))
    expect(retryAt('2d', { endedAt, firstAt, timeZone: LA })).toBe(Date.parse('2026-12-02T09:30:00-08:00'))
  })

  test('never between 21:00 and 08:00 in the workspace time zone: it moves to 08:00', () => {
    expect(outOfQuietHours(at('20:59'), LA)).toBe(at('20:59'))
    expect(outOfQuietHours(at('21:00'), LA)).toBe(Date.parse('2026-12-01T08:00:00-08:00'))
    expect(outOfQuietHours(at('23:40'), LA)).toBe(Date.parse('2026-12-01T08:00:00-08:00'))
    expect(outOfQuietHours(at('03:10'), LA)).toBe(at('08:00'))
    expect(outOfQuietHours(at('08:00'), LA)).toBe(at('08:00'))
    // A call at 20:55 that rang out: "1h" would ring at 21:55, so the next morning at 08:00.
    expect(retryAt('1h', { endedAt: at('20:55'), firstAt: at('20:50'), timeZone: LA })).toBe(
      Date.parse('2026-12-01T08:00:00-08:00'),
    )
    // The same instant is another wall-clock time in Berlin: there it is 05:40 the next day, so 08:00 there.
    expect(outOfQuietHours(at('20:40'), 'Europe/Berlin')).toBe(Date.parse('2026-12-01T08:00:00+01:00'))
  })
})

describe('a call that did not reach the person', () => {
  test('queues the next try after the delay, linked to the chain; the call shows when', async () => {
    const ws = await outboundWorkspace()
    const { room, callId } = await dialWithRetry(ws, ['10m', '1h'])
    const chain = (await chainOf(room))!
    expect(chain).toMatchObject({ state: 'calling', attempt: 1, delays: ['10m', '1h'], workspace_id: ws.id })
    expect(chain.dial).toMatchObject({ goal, first_sentence: firstSentence, assistantId: ws.assistant.id })
    expect(await callRow(callId)).toMatchObject({ retry_chain_id: chain.id, retry_attempt: 1, retry_state: null })

    const finished = await act(agent(ws.id), 'call.finish', { callId, notReached: true })
    expect(finished.status).toBe(200)
    const call = await callRow(callId)
    expect(call.retry_state).toBe('scheduled')
    const expected = retryAt('10m', {
      endedAt: Date.parse(call.ended_at!),
      firstAt: Date.parse(chain.created_at),
      timeZone: LA,
    })
    expect(Date.parse(call.retry_next_at!)).toBe(expected)
    // The answer carries the call with its retry, so the page shows it at once.
    expect(finished.body.rows.calls[0]).toMatchObject({ id: callId, retry_state: 'scheduled' })
    expect(await chainOf(room)).toMatchObject({ state: 'scheduled', delays: ['1h'] })
    expect(retryJobs()).toEqual([
      {
        name: OUTBOUND_RETRY,
        data: { chainId: chain.id, attempt: 2, workspaceId: ws.id },
        options: expect.objectContaining({ singletonKey: `${chain.id}:2`, startAfter: expect.any(Number) }),
      },
    ])
    const startAfter = retryJobs()[0]!.options.startAfter as number
    expect(Math.abs(startAfter - (expected - Date.now()) / 1000)).toBeLessThan(5)
  })

  test('an answered call queues nothing and ends the chain', async () => {
    const ws = await outboundWorkspace()
    const { room, callId } = await dialWithRetry(ws, ['10m'])
    expect((await act(agent(ws.id), 'call.finish', { callId, summary: 'They will be home.' })).status).toBe(200)
    expect(retryJobs()).toEqual([])
    expect(await chainOf(room)).toMatchObject({ state: 'done', dial: null, delays: [] })
    expect((await callRow(callId)).retry_state).toBeNull()
  })

  test('a second end of the same call (an agent retry) queues one try only', async () => {
    const ws = await outboundWorkspace()
    const { callId } = await dialWithRetry(ws, ['10m', '1h'])
    await act(agent(ws.id), 'call.finish', { callId, notReached: true })
    await act(agent(ws.id), 'call.finish', { callId, notReached: true })
    expect(retryJobs()).toHaveLength(1)
  })

  test('a declined call (SIP 603) ends the tries and says why; busy or a voicemail still queues the next', async () => {
    const ws = await outboundWorkspace()
    const { room, callId } = await dialWithRetry(ws, ['10m', '1h'])
    const finished = await act(agent(ws.id), 'call.finish', {
      callId,
      notReached: true,
      notReachedReason: 'declined',
    })
    expect(finished.status).toBe(200)
    expect(retryJobs()).toEqual([])
    expect(await chainOf(room)).toMatchObject({ state: 'declined', dial: null, delays: [] })
    expect(await callRow(callId)).toMatchObject({ retry_state: 'declined', retry_next_at: null })
    expect(finished.body.rows.calls[0]).toMatchObject({ id: callId, retry_state: 'declined' })
    const views = await retryViews(db, ws.id, [await callRow(callId)])
    expect(views.get(callId)).toMatchObject({ state: 'declined', next_at: null, remaining: 0 })
    for (const reason of ['busy', 'voicemail'] as const) {
      const other = await dialWithRetry(ws, ['10m'])
      await act(agent(ws.id), 'call.finish', { callId: other.callId, notReached: true, notReachedReason: reason })
      expect((await callRow(other.callId)).retry_state, reason).toBe('scheduled')
    }
    expect(retryJobs()).toHaveLength(2)
  })

  test('deleting a call stops its tries in the same transaction: the job then rings nobody', async () => {
    const ws = await outboundWorkspace()
    const { callId } = await dialWithRetry(ws, ['10m', '1h'])
    await act(agent(ws.id), 'call.finish', { callId, notReached: true, notReachedReason: 'noAnswer' })
    const deleted = await act(ws.owner, 'call.delete', { callId })
    expect(deleted.status).toBe(200)
    expect(deleted.body.rows.calls[0]).toMatchObject({ id: callId, retry_state: 'cancelled', retry_next_at: null })
    const chainId = (await callRow(callId)).retry_chain_id!
    const [chain] = await db.select().from(outbound_retries).where(eq(outbound_retries.id, chainId))
    expect(chain).toMatchObject({ state: 'cancelled', dial: null, delays: [] })
    const dial = vi.fn()
    expect(await runOutboundRetry(retryJobs()[0]!.data as never, { dial })).toBe('skipped')
    expect(dial).not.toHaveBeenCalled()
    // A deleted call without tries is deleted as before.
    const plain = await act(ws.owner, 'call.delete', { callId: ws.call.id })
    expect(plain.status).toBe(200)
  })

  test('a call without retry is not touched', async () => {
    const ws = await outboundWorkspace()
    const to = randomNumber()
    const dialled = await act(ws.owner, 'call.dial', { to, goal, first_sentence: firstSentence })
    const { callId } = await register(ws, dialled.body.data.room, to)
    await act(agent(ws.id), 'call.finish', { callId, notReached: true })
    expect(retryJobs()).toEqual([])
    expect(await chainOf(dialled.body.data.room)).toBeUndefined()
    expect(await callRow(callId)).toMatchObject({ retry_chain_id: null, retry_state: null })
  })
})

describe('the try', () => {
  test('dials again with the same goal and assistant; its call is try 2 of the chain', async () => {
    const ws = await outboundWorkspace()
    const { room, callId, to } = await dialWithRetry(ws, ['10m', '1h'])
    await act(agent(ws.id), 'call.finish', { callId, notReached: true })
    const job = retryJobs()[0]!
    const midday = () => Date.parse('2026-11-30T12:00:00-08:00')
    expect(await runJob(job, midday)).toBe('dialled')
    const chain = (
      await db
        .select()
        .from(outbound_retries)
        .where(eq(outbound_retries.id, job.data.chainId as string))
    )[0]!
    expect(chain).toMatchObject({ state: 'calling', attempt: 2, delays: ['1h'] })
    expect(chain.room).not.toBe(room)
    expect(dispatched.at(-1)).toBe(chain.room)
    // The first call no longer waits for a try.
    expect(await callRow(callId)).toMatchObject({ retry_state: null, retry_next_at: null })
    const second = await register(ws, chain.room, to)
    expect(await callRow(second.callId)).toMatchObject({ retry_chain_id: chain.id, retry_attempt: 2 })
    // The job again (pg-boss ran it twice): nothing rings.
    const before = dispatched.length
    expect(await runJob(job, midday)).toBe('skipped')
    expect(dispatched.length).toBe(before)
  })

  test('a cancelled chain does not call', async () => {
    const ws = await outboundWorkspace()
    const { callId } = await dialWithRetry(ws, ['10m', '1h'])
    await act(agent(ws.id), 'call.finish', { callId, notReached: true })
    const member = await addMember(ws.id, 'member')
    expect((await act(member, 'call.cancelRetry', { callId })).status).toBe(403)
    const cancelled = await act(ws.owner, 'call.cancelRetry', { callId })
    expect(cancelled.status).toBe(200)
    expect(cancelled.body.data).toEqual({ cancelled: true })
    expect(cancelled.body.rows.calls[0]).toMatchObject({ id: callId, retry_state: 'cancelled', retry_next_at: null })
    const dial = vi.fn()
    expect(await runOutboundRetry(retryJobs()[0]!.data as never, { dial })).toBe('skipped')
    expect(dial).not.toHaveBeenCalled()
    expect((await act(ws.owner, 'call.cancelRetry', { callId })).body.data).toEqual({ cancelled: false })
  })

  test('outbound calls turned off since: the try is refused, said on the call, and not tried again', async () => {
    const ws = await outboundWorkspace()
    const { callId } = await dialWithRetry(ws, ['10m', '1h'])
    await act(agent(ws.id), 'call.finish', { callId, notReached: true })
    await db
      .update(workspace_settings)
      .set({ outbound_calls_enabled: false })
      .where(eq(workspace_settings.workspace_id, ws.id))
    const before = dispatched.length
    expect(await runJob(retryJobs()[0]!, () => Date.parse('2026-11-30T12:00:00-08:00'))).toBe('refused')
    expect(dispatched.length).toBe(before)
    const chainId = (await callRow(callId)).retry_chain_id!
    const [chain] = await db.select().from(outbound_retries).where(eq(outbound_retries.id, chainId))
    expect(chain).toMatchObject({ state: 'refused', dial: null, delays: [] })
    expect(chain?.refusal).toMatch(/not turned on/)
    expect(await callRow(callId)).toMatchObject({ retry_state: 'refused', retry_next_at: null })
    const views = await retryViews(db, ws.id, [await callRow(callId)])
    expect(views.get(callId)).toMatchObject({ state: 'refused', next_at: null, remaining: 0 })
  })

  test('a try that comes up at night (a queue that ran late) moves to 08:00 and does not ring', async () => {
    const ws = await outboundWorkspace()
    const { callId } = await dialWithRetry(ws, ['10m'])
    await act(agent(ws.id), 'call.finish', { callId, notReached: true })
    const night = Date.parse('2026-11-30T23:30:00-08:00')
    const before = dispatched.length
    const job = retryJobs()[0]!
    expect(await runJob(job, () => night)).toBe('moved')
    expect(dispatched.length).toBe(before)
    const morning = Date.parse('2026-12-01T08:00:00-08:00')
    expect(Date.parse((await callRow(callId)).retry_next_at!)).toBe(morning)
    expect(retryJobs().at(-1)!.options.startAfter).toBe((morning - night) / 1000)
  })
})

test('calls_get and calls_list show the tries: the next one and how many are left', async () => {
  const ws = await outboundWorkspace()
  const { callId } = await dialWithRetry(ws, ['10m', '1h', '1d'])
  await act(agent(ws.id), 'call.finish', { callId, notReached: true })
  const views = await retryViews(db, ws.id, [await callRow(callId)])
  expect(views.get(callId)).toEqual({
    attempt: 1,
    state: 'scheduled',
    next_at: (await callRow(callId)).retry_next_at,
    remaining: 3,
  })
})

test('a call of another workspace: its tries cannot be stopped', async () => {
  const ws = await outboundWorkspace()
  const other = await outboundWorkspace()
  const { callId } = await dialWithRetry(ws, ['10m'])
  await act(agent(ws.id), 'call.finish', { callId, notReached: true })
  const refused = await act(other.owner, 'call.cancelRetry', { callId })
  expect(refused.status).toBe(409)
  expect((await callRow(callId)).retry_state).toBe('scheduled')
})
