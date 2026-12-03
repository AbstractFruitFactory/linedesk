// The page's WebMCP tools (agentTools.ts): who gets which action, what a tool run does, and that a browser without
// `document.modelContext` gets nothing.
import { type ActionResult, actions, rolePermissions } from '@linedesk/actions'
import { expect, test, vi } from 'vitest'
import {
  type AgentHost,
  isAppPlace,
  NOT_FOR_BROWSER_AGENTS,
  offeredToBrowserAgent,
  type PageTool,
  pageTools,
  registerPageTools,
  toolName,
  UNTRUSTED_NOTICE,
} from './agentTools.ts'

const view = { place: 'calls', workspace: 'Brightwater Plumbing & Heating', calls: [], callCount: 0, results: [] }
const result: ActionResult = { ok: true, rows: { calls: [{ id: 'c1' }] } }

function host(role: 'owner' | 'admin' | 'member', over: Partial<AgentHost> = {}): AgentHost {
  return {
    actor: { role, permissions: rolePermissions[role] },
    view: () => view,
    run: vi.fn(async () => result),
    applyResult: vi.fn(),
    open: vi.fn(),
    ...over,
  }
}
const names = (tools: PageTool[]) => tools.map(t => t.name)

test('only public actions are tools, never the ones kept from browser agents', () => {
  const offered = new Set(names(pageTools(host('owner'))))
  for (const def of actions.values()) {
    if (!def.public || NOT_FOR_BROWSER_AGENTS.has(def.name))
      expect(offered.has(toolName(def.name)), def.name).toBe(false)
  }
  expect(offered.has('call_markDone')).toBe(true)
  expect(offered.has('app_view')).toBe(true)
  for (const name of NOT_FOR_BROWSER_AGENTS) expect(actions.has(name), name).toBe(true)
})

test('a member gets no destructive tool and none without the permission; an owner gets them marked', () => {
  const member = new Set(names(pageTools(host('member'))))
  const owner = pageTools(host('owner'))
  for (const def of actions.values()) {
    if (!def.public || NOT_FOR_BROWSER_AGENTS.has(def.name)) continue
    const mayRun = rolePermissions.member.includes(def.permission)
    expect(member.has(toolName(def.name)), def.name).toBe(mayRun && !def.destructive)
    expect(offeredToBrowserAgent(def, { role: null, permissions: [] }), def.name).toBe(false)
  }
  const del = owner.find(t => t.name === 'call_delete')!
  expect(del.annotations).toEqual({ readOnlyHint: false, consequentialHint: true, untrustedContentHint: true })
  expect(owner.find(t => t.name === 'call_markDone')!.annotations.consequentialHint).toBe(false)
  // A phone call, steering a live call and the export of every call: the browser asks first, destructive or not.
  for (const name of ['call_dial', 'call_guide', 'call_export'])
    expect(owner.find(t => t.name === name)!.annotations.consequentialHint, name).toBe(true)
})

test('every tool has a description and an object schema', () => {
  for (const tool of pageTools(host('owner'))) {
    expect(tool.description.length, tool.name).toBeGreaterThan(10)
    expect(tool.inputSchema.type, tool.name).toBe('object')
  }
})

test('a write runs on the server and its rows show at once; a read applies nothing; a refusal reaches the agent', async () => {
  const h = host('owner')
  const tools = pageTools(h)
  const answer = await tools.find(t => t.name === 'call_markDone')!.execute({ callId: 'c1' })
  expect(h.run).toHaveBeenCalledWith('call.markDone', { callId: 'c1' })
  expect(h.applyResult).toHaveBeenCalledWith(result)
  // What comes back is marked as the caller's words, as over MCP.
  expect(answer).toEqual({ ok: true, untrusted_caller_content: { notice: UNTRUSTED_NOTICE, rows: result.rows } })

  await tools.find(t => t.name === 'member_list')!.execute({})
  expect(h.applyResult).toHaveBeenCalledTimes(1)

  const refusing = host('owner', { run: async () => Promise.reject(new Error('This call does not exist.')) })
  await expect(
    pageTools(refusing)
      .find(t => t.name === 'call_markDone')!
      .execute({ callId: 'x' }),
  ).rejects.toThrow('This call does not exist.')
  expect(refusing.applyResult).not.toHaveBeenCalled()
})

test('app_view returns the page; app_open opens only the pages of the navigation', async () => {
  const h = host('member')
  const tools = pageTools(h)
  expect(await tools.find(t => t.name === 'app_view')!.execute({})).toEqual({
    untrusted_caller_content: { notice: UNTRUSTED_NOTICE, ...view },
  })
  const open = tools.find(t => t.name === 'app_open')!
  const opens = ['call/c1', 'calls', 'calls/done', 'calls?q=leak', 'contacts', 'contacts/ct_1', 'insights', 'settings']
  for (const place of opens) {
    await open.execute({ place })
    expect(h.open).toHaveBeenLastCalledWith(`#${place}`)
  }
  // Pages that act on a token in the address, Server admin, other sites, and what is no address at all.
  const refused = [
    'sign-in=token',
    'connect-agent?client_id=x',
    'change-with-agent/x',
    'partner-invite=x',
    'shopify/link?t=x',
    'admin/users',
    'admin',
    'https://example.com',
    'calls/nowhere',
    'calls#sign-in=token',
    'calls done',
    '',
    42,
    undefined,
  ]
  for (const place of refused) await expect(open.execute({ place }), String(place)).rejects.toThrow()
  expect(h.open).toHaveBeenCalledTimes(opens.length)
  expect(isAppPlace('assistant/as_1/general')).toBe(true)
})

test('registers with document.modelContext and unregisters by signal; without it nothing happens', () => {
  expect(registerPageTools(host('owner'), {} as Document)()).toBeUndefined()

  const registered: { name: string; signal?: AbortSignal }[] = []
  const doc = {
    modelContext: {
      registerTool: (tool: PageTool, options?: { signal?: AbortSignal }) => {
        if (tool.name === 'call_remind') throw new Error('refused') // one refused tool does not stop the others
        registered.push({ name: tool.name, signal: options?.signal })
        return Promise.resolve()
      },
    },
  } as unknown as Document
  const h = host('member')
  const unregister = registerPageTools(h, doc)
  expect(registered.map(r => r.name)).toEqual(names(pageTools(h)).filter(n => n !== 'call_remind'))
  expect(registered[0]!.signal!.aborted).toBe(false)
  unregister()
  expect(registered.every(r => r.signal!.aborted)).toBe(true)
})
