import { beforeAll, describe, expect, test } from 'vitest'
import { appRequest, createWorkspace, type Workspace } from './helpers.ts'

let ws: Workspace

beforeAll(async () => {
  ws = await createWorkspace('Brightwater Plumbing & Heating')
})

describe('POST /v1/actions/:name body parsing', () => {
  test('returns 400 invalid_json for broken JSON and keeps an empty body as {}', async () => {
    const broken = await appRequest('/v1/actions/calendar.findSlots', {
      method: 'POST',
      headers: { ...ws.owner.headers, 'content-type': 'application/json' },
      body: '{bad',
    })
    expect(broken.status).toBe(400)
    expect(await broken.json()).toEqual({
      ok: false,
      error: expect.any(String),
      code: 'invalid_json',
    })

    const empty = await appRequest('/v1/actions/calendar.findSlots', {
      method: 'POST',
      headers: { ...ws.owner.headers, 'content-type': 'application/json' },
      body: '',
    })
    expect(empty.status).toBe(422)
    expect(await empty.json()).toEqual({
      ok: false,
      error: 'Appointment type ID is required.',
    })
  })
})
