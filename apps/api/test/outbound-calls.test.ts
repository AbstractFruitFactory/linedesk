// Outbound AI calls (call.dial, LIN-873): an owner's or admin's key asks the assistant to phone someone; the API starts
// the agent through a LiveKit dispatch, and the agent registers the call as outbound (call.startOutbound).
import { calls, workspace_settings } from '@linedesk/db'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { db } from '../src/db.ts'
import { act, addMember, agent, createWorkspace, randomNumber, type User, type Workspace } from './helpers.ts'

const LIVEKIT = {
  LIVEKIT_URL: 'ws://livekit.internal:7880',
  LIVEKIT_API_KEY: 'test-key',
  LIVEKIT_API_SECRET: 'test-secret-test-secret-test-secret',
}
const saved = { ...process.env }
const realFetch = globalThis.fetch
/** The dispatches the API sent to LiveKit. */
const dispatched: { url: string; body: Record<string, string> }[] = []

let ws: Workspace
let member: User
beforeAll(async () => {
  Object.assign(process.env, LIVEKIT)
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).startsWith('http://livekit.internal:7880/')) {
      dispatched.push({ url: String(url), body: JSON.parse(String(init?.body)) })
      return new Response('{}', { status: 200 })
    }
    return realFetch(url, init)
  })
  ws = await createWorkspace('Brightwater Plumbing & Heating')
  // Outbound calls are off until a server admin turns them on (workspace.setOutboundCalls).
  await db
    .update(workspace_settings)
    .set({ outbound_calls_enabled: true })
    .where(eq(workspace_settings.workspace_id, ws.id))
  member = await addMember(ws.id, 'member')
})
afterAll(() => {
  vi.restoreAllMocks()
  process.env = saved
})

const goal = 'Ask whether the appointment on Monday at 9 still suits them.'
const firstSentence = 'Hello, this is Maya from Brightwater Plumbing.'

test('an owner has the assistant phone a number: the agent is dispatched with whom to call and why', async () => {
  const to = randomNumber()
  const { status, body } = await act(ws.owner, 'call.dial', { to, goal, first_sentence: firstSentence, language: 'en' })
  expect(status).toBe(200)
  expect(body.data).toMatchObject({ to, from: ws.number, assistantId: ws.assistant.id })
  expect(body.data.room).toMatch(/^outbound-/)
  const sent = dispatched.at(-1)!
  expect(sent.url).toBe('http://livekit.internal:7880/twirp/livekit.AgentDispatchService/CreateDispatch')
  expect(sent.body.room).toBe(body.data.room)
  expect(sent.body.agent_name).toBe('linedesk')
  expect(JSON.parse(sent.body.metadata!)).toEqual({
    source: 'outbound',
    workspaceId: ws.id,
    assistantId: ws.assistant.id,
    to,
    from: ws.number,
    goal,
    firstSentence,
    language: 'en',
  })
})

test('a member may not start outbound calls, and numbers the workspace may not call are refused', async () => {
  const before = dispatched.length
  expect((await act(member, 'call.dial', { to: randomNumber(), goal, first_sentence: firstSentence })).status).toBe(403)
  // A country the workspace has no number in and the install does not allow.
  expect((await act(ws.owner, 'call.dial', { to: '+33612345678', goal, first_sentence: firstSentence })).status).toBe(
    409,
  )
  expect((await act(ws.owner, 'call.dial', { to: '911', goal, first_sentence: firstSentence })).status).toBe(409)
  expect((await act(ws.owner, 'call.dial', { to: ws.number, goal, first_sentence: firstSentence })).status).toBe(409)
  expect(dispatched.length).toBe(before)
})

test('the agent registers the dialled call once, as outbound from the business number to the person', async () => {
  const to = randomNumber()
  const room = `outbound-test-${Date.now()}`
  const { status, body } = await act(agent(ws.id), 'call.startOutbound', { room, assistantId: ws.assistant.id, to })
  expect(status).toBe(200)
  const [call] = await db.select().from(calls).where(eq(calls.id, body.data.callId))
  expect(call).toMatchObject({ direction: 'out', from_number: ws.number, to_number: to, room, workspace_id: ws.id })
  const again = await act(agent(ws.id), 'call.startOutbound', { room, assistantId: ws.assistant.id, to })
  expect(again.status).toBe(409)
})

test('outbound calls stay off until a server admin turns them on, and stay in the country of the number', async () => {
  const off = await createWorkspace('Not turned on')
  const refused = await act(off.owner, 'call.dial', { to: randomNumber(), goal, first_sentence: firstSentence })
  expect(refused.status).toBe(409)
  expect(refused.body.error).toMatch(/not turned on/)
  // The workspace's number is a +1 number: a German number is abroad.
  const abroad = await act(ws.owner, 'call.dial', { to: '+4915112345678', goal, first_sentence: firstSentence })
  expect(abroad.status).toBe(409)
})

test('workspace.getSettings tells the web app whether outbound calls are on', async () => {
  const off = await createWorkspace('Still off')
  expect((await act(off.owner, 'workspace.getSettings', {})).body.data.outboundCallsEnabled).toBe(false)
  expect((await act(ws.owner, 'workspace.getSettings', {})).body.data.outboundCallsEnabled).toBe(true)
})

test('domestic rule: same country, or a country a server admin allowed for the workspace', async () => {
  const { domesticRefusal } = await import('../src/outbound-call.ts')
  expect(domesticRefusal('+4930123456789', '+4915112345678')).toBeNull()
  expect(domesticRefusal('+4930123456789', '+41441234567')).not.toBeNull()
  expect(domesticRefusal('+4930123456789', '+41441234567', ['CH'])).toBeNull()
  expect(domesticRefusal('+4930123456789', '+43123456789', ['CH'])).not.toBeNull()
})
