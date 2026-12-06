import { rolePermissions } from '@linedesk/actions'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const state = vi.hoisted(() => ({
  runAction: vi.fn(),
}))

vi.mock('./db.ts', () => ({ db: {}, pool: {}, ownCommitDb: {} }))
vi.mock('./run-action.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('./run-action.ts')>()
  return { ...actual, runAction: state.runAction }
})
vi.mock('./context.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('./context.ts')>()
  return {
    ...actual,
    resolveCaller: vi.fn(async () => ({
      actor: {
        actorId: 'user_1',
        role: 'owner',
        workspaceId: 'ws_1',
        apiKeyId: 'key_1',
        permissions: rolePermissions.owner,
      },
    })),
    workspaceRefusal: vi.fn(async () => null),
  }
})

const { app } = await import('./app.ts')

const postAction = (name: string, body?: string) =>
  app.request(
    `/v1/actions/${name}`,
    {
      method: 'POST',
      headers: {
        host: 'localhost:5173',
        authorization: 'Bearer ld_test_key',
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body }),
    },
    { incoming: { socket: { remoteAddress: '127.0.0.1', remotePort: 0, remoteFamily: 'IPv4' } } },
  )

beforeEach(() => {
  state.runAction.mockReset().mockResolvedValue({ status: 200, body: { ok: true, rows: {} } })
})

describe('POST /v1/actions/:name request body parsing', () => {
  test.each(['{bad', '{"a": 1,}', '"unterminated', '   '])(
    'returns 400 invalid_json for malformed JSON body: %j',
    async raw => {
      const res = await postAction('calendar.findSlots', raw)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({
        ok: false,
        error: expect.any(String),
        code: 'invalid_json',
      })
      expect(state.runAction).not.toHaveBeenCalled()
    },
  )

  test('treats an empty or omitted body as {}', async () => {
    for (const raw of [undefined, '']) {
      state.runAction.mockClear()
      const res = await postAction('calendar.findSlots', raw)
      expect(res.status).toBe(200)
      expect(state.runAction).toHaveBeenCalledWith('calendar.findSlots', {}, expect.anything(), undefined)
    }
  })

  test('passes parsed JSON to runAction when valid', async () => {
    const res = await postAction('calendar.findSlots', JSON.stringify({ appointmentTypeId: 'at_1' }))
    expect(res.status).toBe(200)
    expect(state.runAction).toHaveBeenCalledWith(
      'calendar.findSlots',
      { appointmentTypeId: 'at_1' },
      expect.anything(),
      undefined,
    )
  })
})
