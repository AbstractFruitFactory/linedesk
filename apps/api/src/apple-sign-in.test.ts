import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { appleCallbackRedirect, appleClientSecret, appleProvider, readAppleConfig, toPem } from './apple-sign-in.ts'

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const env = {
  APPLE_CLIENT_ID: 'ai.example.signin',
  APPLE_TEAM_ID: 'TEAM123456',
  APPLE_KEY_ID: 'KEY1234567',
  APPLE_PRIVATE_KEY: pem,
}

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())

describe('readAppleConfig', () => {
  it('is off until all four values are there', () => {
    expect(readAppleConfig({})).toBeNull()
    expect(readAppleConfig({ ...env, APPLE_KEY_ID: ' ' })).toBeNull()
    expect(readAppleConfig(env)).toMatchObject({
      clientId: 'ai.example.signin',
      teamId: 'TEAM123456',
      appBundleId: null,
    })
    expect(readAppleConfig({ ...env, APPLE_APP_BUNDLE_ID: 'ai.example.app' })?.appBundleId).toBe('ai.example.app')
  })
})

describe('toPem', () => {
  it('takes the key on one line, with \\n, or as Apple gives it', () => {
    const oneLine = pem.replace(/\n/g, ' ')
    const escaped = pem.replace(/\n/g, '\\n')
    expect(toPem(oneLine)).toBe(toPem(pem))
    expect(toPem(escaped)).toBe(toPem(pem))
  })

  it('refuses something that is not an Apple (EC P-256) key', () => {
    expect(() => toPem('not a key')).toThrow(/APPLE_PRIVATE_KEY/)
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' })
    expect(() => toPem(rsa.toString())).toThrow(/APPLE_PRIVATE_KEY/)
  })

  it('turns Apple off for a bad key instead of failing the start', () => {
    expect(readAppleConfig({ ...env, APPLE_PRIVATE_KEY: 'junk' })).toBeNull()
  })
})

describe('appleClientSecret', () => {
  it('is an ES256 JWT for Apple, signed with the key, valid for 150 days', () => {
    const config = readAppleConfig(env)!
    const jwt = appleClientSecret(config, 1_000_000)
    const [header, claims, signature] = jwt.split('.') as [string, string, string]
    expect(decode(header)).toEqual({ alg: 'ES256', kid: 'KEY1234567' })
    expect(decode(claims)).toEqual({
      iss: 'TEAM123456',
      iat: 1_000_000,
      exp: 1_000_000 + 150 * 24 * 60 * 60,
      aud: 'https://appleid.apple.com',
      sub: 'ai.example.signin',
    })
    const ok = verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    )
    expect(ok).toBe(true)
  })
})

describe('appleProvider', () => {
  it('makes the client secret when it is read, and keeps it until it is renewed', () => {
    const provider = appleProvider(readAppleConfig({ ...env, APPLE_APP_BUNDLE_ID: 'ai.example.app' })!, null)
    const first = provider.clientSecret
    expect(first.split('.')).toHaveLength(3)
    expect(provider.clientSecret).toBe(first)
    expect(provider).toMatchObject({ clientId: 'ai.example.signin', appBundleIdentifier: 'ai.example.app' })
  })
})

describe('appleCallbackRedirect', () => {
  it('passes the answer on as a GET and drops everything else', () => {
    const user = JSON.stringify({ name: { firstName: 'Mike', lastName: 'Brennan' }, email: 'mike@example.com' })
    const url = appleCallbackRedirect({ code: 'c1', state: 's1', id_token: 'x', user, other: 'y' })
    expect(url.startsWith('/api/auth/callback/apple?')).toBe(true)
    const params = new URLSearchParams(url.split('?')[1])
    // The name only: the email never goes into the address.
    expect(Object.fromEntries(params)).toEqual({
      code: 'c1',
      state: 's1',
      user: JSON.stringify({ name: { firstName: 'Mike', lastName: 'Brennan' } }),
    })
    expect(new URLSearchParams(appleCallbackRedirect({ code: 'c', user: 'not json' }).split('?')[1]).has('user')).toBe(
      false,
    )
  })

  it('passes an error on', () => {
    const params = new URLSearchParams(appleCallbackRedirect({ error: 'user_cancelled_authorize' }).split('?')[1])
    expect(params.get('error')).toBe('user_cancelled_authorize')
  })
})
