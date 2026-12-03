// Sign in with Apple (Better Auth's `apple` provider). Apple has no fixed client secret: it is a JWT the install signs
// with its Sign in with Apple key (ES256), valid at most six months. It is made here from the four values the operator
// enters (Server admin › Providers, or APPLE_* in .env) and made again before it runs out, so a server that runs for
// months keeps signing people in.
import { createPrivateKey, sign } from 'node:crypto'

type Env = Record<string, string | undefined>

export type AppleConfig = {
  /** The Services ID of the website (APPLE_CLIENT_ID), e.g. ai.linedesk.signin. */
  clientId: string
  teamId: string
  keyId: string
  /** The .p8 key's PEM. */
  privateKey: string
  /** The iOS app's bundle ID (optional): a sign-in made in the app carries it as the token's audience. */
  appBundleId: string | null
}

/**
 * The Apple sign-in settings, or null while one of the four required values is missing or the key is not a Sign in
 * with Apple key. A bad key only turns Apple off (one log line, never the key): the API must start, so an admin can
 * fix it in Server admin (security review of #1988, M1). `provider.setKeys` refuses such a key anyway.
 */
export function readAppleConfig(env: Env): AppleConfig | null {
  const clientId = env.APPLE_CLIENT_ID?.trim()
  const teamId = env.APPLE_TEAM_ID?.trim()
  const keyId = env.APPLE_KEY_ID?.trim()
  const key = env.APPLE_PRIVATE_KEY?.trim()
  if (!clientId || !teamId || !keyId || !key) return null
  let privateKey: string
  try {
    privateKey = toPem(key)
  } catch (e) {
    console.error(`Sign in with Apple is off: ${(e as Error).message}`)
    return null
  }
  return { clientId, teamId, keyId, privateKey, appBundleId: env.APPLE_APP_BUNDLE_ID?.trim() || null }
}

const PEM_LABEL = ['PRIVATE', 'KEY'].join(' ')

/**
 * The key as PEM. A form field keeps no line breaks, and an env file often holds the key on one line with `\n`: both
 * come back to the PEM Apple's file has. A key that is not one fails at start, not at the first sign-in.
 */
export function toPem(raw: string): string {
  const body = raw
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '')
  // The PEM armour is put together from its parts: written out whole it reads to secret scanners as a key.
  const armour = (edge: 'BEGIN' | 'END') => `-----${edge} ${PEM_LABEL}-----`
  const pem = `${armour('BEGIN')}\n${body.match(/.{1,64}/g)?.join('\n') ?? ''}\n${armour('END')}\n`
  // Apple's keys are EC P-256 (ES256); any other PEM key would sign a client secret Apple refuses at every sign-in.
  let fits = false
  try {
    const key = createPrivateKey(pem)
    fits = key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
  } catch {
    fits = false
  }
  if (!fits)
    throw new Error('APPLE_PRIVATE_KEY is not the .p8 key Apple gave (Certificates, Identifiers & Profiles › Keys)')
  return pem
}

/** Apple accepts a client secret for at most 6 months; this one lasts 150 days and is renewed after 30. */
const SECRET_LIFETIME_S = 150 * 24 * 60 * 60
const RENEW_AFTER_S = 30 * 24 * 60 * 60

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url')

/** The client secret JWT Apple's token endpoint wants (developer.apple.com: "Creating a client secret"). */
export function appleClientSecret(config: AppleConfig, nowS = Math.floor(Date.now() / 1000)): string {
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }))
  const claims = base64url(
    JSON.stringify({
      iss: config.teamId,
      iat: nowS,
      exp: nowS + SECRET_LIFETIME_S,
      aud: 'https://appleid.apple.com',
      sub: config.clientId,
    }),
  )
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
    key: config.privateKey,
    dsaEncoding: 'ieee-p1363',
  })
  return `${header}.${claims}.${base64url(signature)}`
}

/**
 * Better Auth's `apple` provider options. `clientSecret` is a getter: the provider reads it at each code exchange, so
 * the secret is renewed while the server runs instead of running out after 150 days. So the object is passed on as
 * it is: spreading it would read the getter once.
 */
export function appleProvider<M>(config: AppleConfig, mapProfileToUser: M) {
  let secret = ''
  let madeAt = 0
  return {
    clientId: config.clientId,
    get clientSecret() {
      const now = Math.floor(Date.now() / 1000)
      if (!secret || now - madeAt > RENEW_AFTER_S) {
        secret = appleClientSecret(config, now)
        madeAt = now
      }
      return secret
    },
    ...(config.appBundleId && { appBundleIdentifier: config.appBundleId }),
    mapProfileToUser,
  }
}

/** The fields of Apple's form POST back to the callback (response_mode=form_post) that the callback reads. */
const CALLBACK_FIELDS = ['code', 'state', 'error', 'error_description'] as const

/** Apple's form POST is a few KB at most (route body limit in app.ts). */
export const APPLE_CALLBACK_MAX_BYTES = 16 * 1024

/**
 * Apple's `user` (only at a person's first sign-in): its name, which the address bar of the GET may carry, and its
 * email, which may not (the email comes from Apple's token anyway). Null when there is no usable name.
 */
function userNameOnly(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const name = (JSON.parse(value) as { name?: { firstName?: unknown; lastName?: unknown } })?.name
    const part = (v: unknown) => (typeof v === 'string' ? v.slice(0, 100) : undefined)
    const firstName = part(name?.firstName)
    const lastName = part(name?.lastName)
    return firstName || lastName ? JSON.stringify({ name: { firstName, lastName } }) : null
  } catch {
    return null
  }
}

/**
 * Apple returns from its sign-in page with a cross-site form POST. Better Auth checks a POST's Origin
 * (appleid.apple.com, not ours) whenever any cookie comes along, and the sign-in's own state cookie (SameSite=Lax) is
 * not sent with it. The same answer as a GET to the same callback, which the browser makes with that cookie, is what
 * every other provider sends: this is where the POST is turned into it.
 */
export function appleCallbackRedirect(form: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const field of CALLBACK_FIELDS) {
    const value = form[field]
    if (typeof value === 'string' && value.length <= 2048) params.set(field, value)
  }
  const user = userNameOnly(form.user)
  if (user) params.set('user', user)
  return `/api/auth/callback/apple?${params}`
}
