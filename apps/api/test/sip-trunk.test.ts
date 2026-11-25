// A workspace's own phone system (sip-trunk.ts): a number connected with sipTrunk.connectNumber is answered through
// the workspace's own LiveKit trunk, which holds exactly its numbers and its user name and password; the install's
// trunk never gets it, no carrier is asked, and the password leaves the server once. LiveKit is a fake here that
// keeps trunks and dispatch rules and refuses, as LiveKit does, a number on two trunks.
// Reads every workspace's numbers and writes the install's trunks, so this file has a database of its own (INSTANCE_WIDE_FILES).

import { commands, phone_numbers, provider_settings } from '@linedesk/db'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '../src/db.ts'
import { INBOUND_TRUNK_NAME, syncInboundTrunk } from '../src/inbound-trunk.ts'
import { actions } from '@linedesk/actions'
import { mayRunWhileImpersonating } from '../src/impersonation-guard.ts'
import { installDestinations, workspaceOutboundCountries } from '../src/outbound-policy.ts'
import { SIP_NUMBERS_MAX, sipTrunkName } from '../src/sip-trunk.ts'
import { act, addMember, agent, createWorkspace, type User, type Workspace } from './helpers.ts'

const env = {
  LIVEKIT_URL: 'ws://livekit.test:7880',
  LIVEKIT_API_KEY: 'lk-key',
  LIVEKIT_API_SECRET: 'lk-secret-lk-secret-lk-secret-lk',
  LIVEKIT_SIP_ENDPOINT: 'sip.linedesk.test',
}

type Trunk = {
  sip_trunk_id: string
  name: string
  numbers: string[]
  auth_username?: string
  auth_password?: string
  metadata?: string
  max_call_duration?: string
  include_headers?: string
}
type Rule = { sip_dispatch_rule_id: string; name: string; trunk_ids: string[] }

/** LiveKit's SIP API, keeping state; answers with the proto field names, as LiveKit's Twirp server does. */
function fakeLivekit() {
  const trunks: Trunk[] = [{ sip_trunk_id: 'ST_install', name: INBOUND_TRUNK_NAME, numbers: ['+15035550100'] }]
  const rules: Rule[] = [{ sip_dispatch_rule_id: 'SDR_1', name: INBOUND_TRUNK_NAME, trunk_ids: ['ST_install'] }]
  const requests: { method: string; body: Record<string, any> }[] = []
  let next = 1
  const conflict = (id: string, numbers: string[]) =>
    trunks.some(t => t.sip_trunk_id !== id && t.numbers.some(n => numbers.includes(n)))
  const refused = (msg: string) => Response.json({ code: 'invalid_argument', msg }, { status: 400 })
  const stored = (id: string, t: Record<string, any>): Trunk => ({
    sip_trunk_id: id,
    name: t.name,
    numbers: t.numbers ?? [],
    auth_username: t.authUsername,
    auth_password: t.authPassword,
    metadata: t.metadata,
    max_call_duration: t.maxCallDuration,
    include_headers: t.includeHeaders,
  })
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = String(input).split('/').pop()!
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, any>
    requests.push({ method, body })
    if (method === 'ListSIPInboundTrunk') return Response.json({ items: trunks })
    if (method === 'ListSIPDispatchRule') return Response.json({ items: rules })
    if (method === 'CreateSIPInboundTrunk') {
      const id = `ST_own${next++}`
      if (conflict(id, body.trunk.numbers)) return refused('Conflicting inbound SIP Trunks')
      trunks.push(stored(id, body.trunk))
      return Response.json(trunks.at(-1))
    }
    if (method === 'UpdateSIPInboundTrunk') {
      const index = trunks.findIndex(t => t.sip_trunk_id === body.sipTrunkId)
      if (index < 0) return refused('trunk id must be set')
      const numbers: string[] = body.replace ? body.replace.numbers : body.update.numbers.set
      if (conflict(body.sipTrunkId, numbers)) return refused('Conflicting inbound SIP Trunks')
      trunks[index] = body.replace ? stored(body.sipTrunkId, body.replace) : { ...trunks[index]!, numbers }
      return Response.json(trunks[index])
    }
    if (method === 'DeleteSIPTrunk') {
      trunks.splice(
        trunks.findIndex(t => t.sip_trunk_id === body.sipTrunkId),
        1,
      )
      return Response.json({})
    }
    if (method === 'UpdateSIPDispatchRule') {
      const rule = rules.find(r => r.sip_dispatch_rule_id === body.sipDispatchRuleId)!
      rule.trunk_ids = body.update.trunkIds.set
      return Response.json(rule)
    }
    return Response.json({ code: 'bad_route', msg: 'no fake' }, { status: 404 })
  }) as unknown as typeof globalThis.fetch
  const own = (workspaceId: string) => trunks.find(t => t.name === sipTrunkName(workspaceId))
  return { fetch, requests, trunks, rules, own, install: () => trunks[0]! }
}

const inWs = (who: User, ws: Workspace) => ({ headers: { ...who.headers, 'x-workspace-id': ws.id } })
const number = () => `+4930${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const rowOf = async (e164: string) => (await db.select().from(phone_numbers).where(eq(phone_numbers.e164, e164)))[0]

let a: Workspace
let b: Workspace
let member: User
let livekit: ReturnType<typeof fakeLivekit>

beforeAll(async () => {
  a = await createWorkspace('Brightwater Plumbing & Heating')
  b = await createWorkspace('Rosewood Dental')
  member = await addMember(a.id, 'member')
})
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  livekit = fakeLivekit()
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
  vi.stubGlobal('fetch', livekit.fetch)
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await db.delete(phone_numbers).where(eq(phone_numbers.carrier_account, 'sip'))
  await db.delete(provider_settings).where(eq(provider_settings.provider, 'sip'))
})

describe('permission', () => {
  test('members and the agent may neither read, connect nor make a password; another workspace is refused', async () => {
    for (const [name, input] of [
      ['sipTrunk.get', {}],
      ['sipTrunk.connectNumber', { e164: number() }],
      ['sipTrunk.newPassword', {}],
    ] as const) {
      expect((await act(inWs(member, a), name, input)).status).toBe(403)
      expect((await act(agent(a.id), name, input)).status).toBe(403)
      expect((await act(inWs(a.owner, b), name, input)).status).toBe(403)
    }
    expect(livekit.requests).toEqual([])
  })

  test('support access never gets the password, even with edits on', () => {
    for (const name of ['sipTrunk.connectNumber', 'sipTrunk.newPassword'])
      expect(mayRunWhileImpersonating(actions.get(name)!, { edits: true })).toBe(false)
    expect(mayRunWhileImpersonating(actions.get('sipTrunk.get')!)).toBe(true)
  })
})

describe('a number nobody proved they hold', () => {
  test('opens no country for outbound calls, for the workspace or the install', async () => {
    const before = {
      install: await db.transaction(tx => installDestinations(tx, {})),
      workspace: await db.transaction(tx => workspaceOutboundCountries(tx, a.id, { env: {} })),
    }
    expect((await act(a.owner, 'sipTrunk.connectNumber', { e164: '+5371234567' })).status).toBe(200)
    expect(await db.transaction(tx => installDestinations(tx, {}))).toEqual(before.install)
    expect(await db.transaction(tx => workspaceOutboundCountries(tx, a.id, { env: {} }))).toEqual(before.workspace)
    expect(before.install).not.toContain('CU')
  })

  test(`a workspace connects at most ${SIP_NUMBERS_MAX}`, async () => {
    await db.insert(phone_numbers).values(
      Array.from({ length: SIP_NUMBERS_MAX }, () => ({
        id: `pn_${crypto.randomUUID()}`,
        workspace_id: b.id,
        e164: number(),
        provider: 'byo_sip' as const,
        carrier_account: 'sip' as const,
      })),
    )
    const res = await act(b.owner, 'sipTrunk.connectNumber', { e164: number() })
    expect(res.status).toBe(409)
    expect(res.body.error).toContain(String(SIP_NUMBERS_MAX))
  })
})

describe('sipTrunk.connectNumber', () => {
  test('the first number makes the credentials, shows the password once and gets a trunk of its own', async () => {
    const e164 = number()
    const res = await act(a.owner, 'sipTrunk.connectNumber', { e164 })
    expect(res.status).toBe(200)
    const data = res.body.data
    expect(data).toMatchObject({ available: true, host: 'sip.linedesk.test', port: 5060, transport: 'tcp' })
    expect(data.username).toMatch(/^ld[0-9a-f]{16}$/)
    expect(data.password).toMatch(/^[A-Za-z0-9]{32}$/)

    expect(await rowOf(e164)).toMatchObject({
      workspace_id: a.id,
      provider: 'byo_sip',
      carrier_account: 'sip',
      purchased: false,
      mode: 'new',
      assistant_id: a.assistant.id,
      verified_at: null,
    })
    // Its own trunk: exactly this number, these credentials, the install trunk's headers and call length.
    expect(livekit.own(a.id)).toMatchObject({
      numbers: [e164],
      auth_username: data.username,
      auth_password: data.password,
      // Not every header: the phone system's Proxy-Authorization would reach the call room.
      include_headers: 'SIP_X_HEADERS',
      max_call_duration: '7200s',
    })
    // Never on the install's trunk (carriers' addresses, no password), which keeps the carrier numbers only.
    expect(livekit.install().numbers).not.toContain(e164)
    expect(livekit.install().numbers).toContain(a.number)
    // The dispatch rule takes the own trunk's calls too.
    expect(livekit.rules[0]!.trunk_ids).toEqual(['ST_install', livekit.own(a.id)!.sip_trunk_id])

    // Stored encrypted, and the command log has no password.
    const stored = await db.select().from(provider_settings).where(eq(provider_settings.workspace_id, a.id))
    expect(stored.map(r => r.field).sort()).toEqual(['password', 'username'])
    expect(JSON.stringify(stored)).not.toContain(data.password)
    const logged = await db
      .select()
      .from(commands)
      .where(and(eq(commands.workspace_id, a.id), eq(commands.action, 'sipTrunk.connectNumber')))
    expect(logged.length).toBeGreaterThan(0)
    expect(JSON.stringify(logged)).not.toContain(data.password)

    // Reading it again never shows the password.
    const read = await act(a.owner, 'sipTrunk.get', {})
    expect(read.body.data).toEqual({
      available: true,
      host: 'sip.linedesk.test',
      port: 5060,
      transport: 'tcp',
      username: data.username,
    })
  })

  test('a second number joins the same trunk with the same credentials, and no password is shown again', async () => {
    const [first, second] = [number(), number()]
    const one = (await act(a.owner, 'sipTrunk.connectNumber', { e164: first })).body.data
    const two = await act(a.owner, 'sipTrunk.connectNumber', { e164: second })
    expect(two.status).toBe(200)
    expect(two.body.data).toMatchObject({ username: one.username, password: null })
    expect(livekit.own(a.id)!.numbers.sort()).toEqual([first, second].sort())
    expect(livekit.own(a.id)!.auth_password).toBe(one.password)
    expect(livekit.trunks.filter(t => t.name === sipTrunkName(a.id))).toHaveLength(1)
  })

  test("each workspace has its own trunk and credentials; a number is one workspace's only", async () => {
    const [mine, theirs] = [number(), number()]
    const one = (await act(a.owner, 'sipTrunk.connectNumber', { e164: mine })).body.data
    const two = (await act(b.owner, 'sipTrunk.connectNumber', { e164: theirs })).body.data
    expect(two.username).not.toBe(one.username)
    expect(two.password).not.toBe(one.password)
    expect(livekit.own(a.id)).toMatchObject({ numbers: [mine], auth_username: one.username })
    expect(livekit.own(b.id)).toMatchObject({
      numbers: [theirs],
      auth_username: two.username,
      auth_password: two.password,
    })
    // A number that is set up anywhere (another workspace's phone system, a carrier number) is refused.
    expect((await act(b.owner, 'sipTrunk.connectNumber', { e164: mine })).status).toBe(409)
    expect((await act(b.owner, 'sipTrunk.connectNumber', { e164: a.number })).status).toBe(409)
    expect(livekit.own(b.id)!.numbers).toEqual([theirs])
    // b reads only its own user name.
    expect((await act(b.owner, 'sipTrunk.get', {})).body.data.username).toBe(two.username)
  })

  test('refused on a server without a SIP address: nothing stored, nothing asked', async () => {
    vi.stubEnv('LIVEKIT_SIP_ENDPOINT', '')
    const e164 = number()
    const res = await act(a.owner, 'sipTrunk.connectNumber', { e164 })
    expect(res.status).toBe(409)
    expect(await rowOf(e164)).toBeUndefined()
    expect((await act(a.owner, 'sipTrunk.get', {})).body.data).toMatchObject({
      available: false,
      host: null,
      username: null,
    })
  })

  test('a number must be in international format', async () => {
    for (const e164 of ['030111111', '4930111111', '21'])
      expect((await act(a.owner, 'sipTrunk.connectNumber', { e164 })).status).toBe(422)
  })
})

describe('sipTrunk.newPassword', () => {
  test('the trunk gets the new password in place; the old one is gone', async () => {
    const e164 = number()
    const before = (await act(a.owner, 'sipTrunk.connectNumber', { e164 })).body.data
    const id = livekit.own(a.id)!.sip_trunk_id
    const res = await act(a.owner, 'sipTrunk.newPassword', {})
    expect(res.status).toBe(200)
    expect(res.body.data.username).toBe(before.username)
    expect(res.body.data.password).toMatch(/^[A-Za-z0-9]{32}$/)
    expect(res.body.data.password).not.toBe(before.password)
    expect(livekit.own(a.id)).toMatchObject({
      sip_trunk_id: id,
      numbers: [e164],
      auth_password: res.body.data.password,
    })
    const logged = await db
      .select()
      .from(commands)
      .where(and(eq(commands.workspace_id, a.id), eq(commands.action, 'sipTrunk.newPassword')))
    expect(JSON.stringify(logged)).not.toContain(res.body.data.password)
  })
})

describe('phoneNumber.release', () => {
  test('takes the number off the own trunk; the last one removes the trunk and its place in the dispatch rule', async () => {
    const [first, second] = [number(), number()]
    await act(a.owner, 'sipTrunk.connectNumber', { e164: first })
    await act(a.owner, 'sipTrunk.connectNumber', { e164: second })
    const id = livekit.own(a.id)!.sip_trunk_id

    const one = await act(a.owner, 'phoneNumber.release', { phoneNumberId: (await rowOf(first))!.id, confirm: first })
    expect(one.status).toBe(200)
    // No carrier has the number: nothing released or un-routed there.
    expect(one.body.data).toEqual({ releasedAtCarrier: false, unroutedAtCarrier: false })
    expect(livekit.own(a.id)).toMatchObject({ sip_trunk_id: id, numbers: [second] })

    await act(a.owner, 'phoneNumber.release', { phoneNumberId: (await rowOf(second))!.id, confirm: second })
    expect(livekit.own(a.id)).toBeUndefined()
    expect(livekit.rules[0]!.trunk_ids).toEqual(['ST_install'])
    expect(livekit.install().numbers).toContain(a.number)
  })
})

describe('the sync', () => {
  test('puts right a trunk LiveKit lost, a wrong password and a trunk of a workspace without numbers', async () => {
    const e164 = number()
    const data = (await act(a.owner, 'sipTrunk.connectNumber', { e164 })).body.data
    // LiveKit lost its trunks (a Redis without its volume), and has one left over from a deleted workspace.
    livekit.trunks.splice(1)
    livekit.trunks.push({ sip_trunk_id: 'ST_gone', name: sipTrunkName('ws_deleted'), numbers: ['+4930999'] })
    livekit.rules[0]!.trunk_ids = ['ST_install', 'ST_gone']
    await syncInboundTrunk({ env, fetch: livekit.fetch })
    expect(livekit.own(a.id)).toMatchObject({
      numbers: [e164],
      auth_username: data.username,
      auth_password: data.password,
    })
    expect(livekit.own('ws_deleted')).toBeUndefined()
    expect(livekit.rules[0]!.trunk_ids).toEqual(['ST_install', livekit.own(a.id)!.sip_trunk_id])

    // A password LiveKit does not have yet (the write after sipTrunk.newPassword failed): written by the next sync.
    livekit.own(a.id)!.auth_password = 'old'
    livekit.own(a.id)!.metadata = 'linedesk:old'
    await syncInboundTrunk({ env, fetch: livekit.fetch })
    expect(livekit.own(a.id)!.auth_password).toBe(data.password)

    // A trunk LiveKit refuses (b's number is still on another trunk) does not keep a's from its new password.
    const stuck = number()
    await db
      .insert(phone_numbers)
      .values({
        id: `pn_${crypto.randomUUID()}`,
        workspace_id: b.id,
        e164: stuck,
        provider: 'byo_sip',
        carrier_account: 'sip',
      })
    livekit.trunks.push({ sip_trunk_id: 'ST_other', name: 'an-operators-own', numbers: [stuck] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(b.owner, 'sipTrunk.newPassword', {})
    livekit.own(a.id)!.metadata = 'linedesk:old'
    livekit.own(a.id)!.auth_password = 'old'
    await expect(syncInboundTrunk({ env, fetch: livekit.fetch })).rejects.toThrow('CreateSIPInboundTrunk')
    expect(livekit.own(a.id)!.auth_password).toBe(data.password)
    expect(livekit.own(b.id)).toBeUndefined()
    livekit.trunks.splice(
      livekit.trunks.findIndex(t => t.sip_trunk_id === 'ST_other'),
      1,
    )
    await db.delete(phone_numbers).where(eq(phone_numbers.e164, stuck))

    // Already right: nothing is written.
    const writes = livekit.requests.length
    await syncInboundTrunk({ env, fetch: livekit.fetch })
    expect(
      livekit.requests
        .slice(writes)
        .map(r => r.method)
        .sort(),
    ).toEqual(['ListSIPDispatchRule', 'ListSIPInboundTrunk'])
  })
})
