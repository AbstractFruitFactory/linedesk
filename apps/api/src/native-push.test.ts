import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { apnsBody, fcmMessage, probeFcm, readApnsConfig, readFcmConfig, sendFcm } from './native-push.ts'

const payload = {
  callId: 'call_1',
  kind: 'urgent' as const,
  urgent: true,
  title: 'Urgent: Sarah Whitfield',
  body: 'Burst pipe',
}
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
const serviceAccount = JSON.stringify({
  project_id: 'linedesk-app',
  client_email: 'push@example.com',
  private_key: rsa,
})

describe('readApnsConfig', () => {
  it('needs all four values; the key may come without line breaks', () => {
    expect(readApnsConfig({ APNS_KEY_P8: ec, APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' })).toBeNull()
    const config = readApnsConfig({
      APNS_KEY_P8: ec.replace(/\n/g, ' '),
      APNS_KEY_ID: 'K',
      APNS_TEAM_ID: 'T',
      APNS_BUNDLE_ID: 'ai.example.app',
    })
    expect(config?.key).toBe(ec)
  })
})

describe('readFcmConfig', () => {
  it('reads the service account file, and nothing from a broken one', () => {
    expect(readFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: serviceAccount })).toMatchObject({ projectId: 'linedesk-app' })
    expect(readFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: '{nope' })).toBeNull()
    expect(readFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: '{"project_id":"x"}' })).toBeNull()
  })
})

describe('the notification', () => {
  it('APNs: alert, one thread per call, time-sensitive when urgent', () => {
    expect(apnsBody(payload)).toEqual({
      aps: {
        alert: { title: 'Urgent: Sarah Whitfield', body: 'Burst pipe' },
        sound: 'default',
        'thread-id': 'call_1',
        'interruption-level': 'time-sensitive',
      },
      callId: 'call_1',
      kind: 'urgent',
    })
    expect(apnsBody({ ...payload, urgent: false, body: '' }).aps).toMatchObject({
      alert: { title: payload.title },
      'interruption-level': 'active',
    })
  })

  it('FCM: the calls channel, private on the lock screen, newer news about the call replaces older', () => {
    const { message } = fcmMessage('tok', payload)
    expect(message.token).toBe('tok')
    expect(message.data).toEqual({ callId: 'call_1', kind: 'urgent' })
    expect(message.android).toMatchObject({
      priority: 'HIGH',
      collapse_key: 'call_1',
      notification: { tag: 'call_1', channel_id: 'calls-v2', visibility: 'PRIVATE' },
    })
  })
})

describe('sendFcm', () => {
  const config = readFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: serviceAccount })!
  const fakeGoogle = (send: Response) => {
    const calls: string[] = []
    const doFetch = (async (url: string) => {
      calls.push(String(url))
      if (String(url).includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 })
      return send
    }) as typeof fetch
    return { calls, doFetch }
  }

  it('sends with an access token from the service account', async () => {
    const google = fakeGoogle(Response.json({ name: 'projects/x/messages/1' }))
    expect(await sendFcm(config, 'tok', payload, 1000, google.doFetch)).toBe('sent')
    expect(google.calls.at(-1)).toBe('https://fcm.googleapis.com/v1/projects/linedesk-app/messages:send')
  })

  it('a removed app is gone, a server error is an error', async () => {
    const gone = Response.json(
      { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } },
      { status: 404 },
    )
    expect(await sendFcm(config, 'tok', payload, 1000, fakeGoogle(gone).doFetch)).toBe('gone')
    // A 404 without UNREGISTERED (a wrong project, a proxy) says nothing about the phone: an error, the device stays.
    const notFound = Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 })
    await expect(sendFcm(config, 'tok', payload, 1000, fakeGoogle(notFound).doFetch)).rejects.toThrow(/404/)
    await expect(
      sendFcm(config, 'tok', payload, 1000, fakeGoogle(new Response('', { status: 503 })).doFetch),
    ).rejects.toThrow(/503/)
    // A refused message is no proof that the phone is gone: an error, the device stays.
    const refused = Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 })
    await expect(sendFcm(config, 'tok', payload, 1000, fakeGoogle(refused).doFetch)).rejects.toThrow(/INVALID_ARGUMENT/)
  })

  it('test connection: a made-up token Google refuses means the keys work', async () => {
    expect(await probeFcm(config, 1000, fakeGoogle(new Response('{}', { status: 400 })).doFetch)).toBe('ok')
    expect(await probeFcm(config, 1000, fakeGoogle(new Response('{}', { status: 403 })).doFetch)).toBe('project')
  })
})
