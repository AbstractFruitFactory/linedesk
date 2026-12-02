// The sign-in hand-back of the Linedesk app (app-sign-in.ts) through its real endpoints: a browser starts it with the
// app's challenge, signs in, asks for a code; the app's web view redeems the code with its verifier. Another site can
// use none of the endpoints, a code works once and only with its verifier, and only while the browser's sign-in lasts.
import { randomBytes } from 'node:crypto'
import { session, user } from '@linedesk/db'
import { eq } from 'drizzle-orm'
import { describe, expect, test, vi } from 'vitest'

// Better Auth skips its origin checks when NODE_ENV is `test` or TEST is set (vitest sets both). auth.ts keeps them on
// unless NODE_ENV is `test`: this file runs as a server does, with TEST still set, so a stray TEST cannot turn them off.
vi.hoisted(() => {
  process.env.NODE_ENV = 'development'
})

const { AUTH_MAX_BODY_BYTES } = await import('../src/app.ts')
const { sha256 } = await import('../src/app-sign-in-pkce.ts')
const { db } = await import('../src/db.ts')
const { appRequest, FROM, randomIp, signIn, signUp } = await import('./helpers.ts')

const ORIGIN = 'http://localhost:5173'
const EVIL = 'https://evil.example'
const token = () => randomBytes(32).toString('base64url')

const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map(c => c.split(';')[0]!)
    .filter(c => !c.endsWith('='))
    .join('; ')

function post(path: string, body: unknown, { cookie, origin = ORIGIN }: { cookie?: string; origin?: string } = {}) {
  return appRequest(`/api/auth${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      [FROM]: randomIp(),
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  })
}

const emailOf = async (userId: string) =>
  (await db.select({ email: user.email }).from(user).where(eq(user.id, userId)))[0]!.email

/** A browser that started the hand-back with the app's challenge and then signed in: its cookies and session. */
async function browserSignedIn() {
  const who = await signUp()
  const verifier = token()
  const started = await post('/app-sign-in/start', { challenge: sha256(verifier) })
  expect(started.status).toBe(200)
  const startCookie = cookiesOf(started)
  expect(startCookie).toBeTruthy()
  const sessionCookie = await signIn(await emailOf(who.userId), startCookie)
  const cookie = `${startCookie}; ${sessionCookie}`
  const sessions = await db.select().from(session).where(eq(session.userId, who.userId))
  const browserSession = sessions.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!
  return { who, verifier, cookie, browserSession }
}

async function codeFor(cookie: string) {
  const res = await post('/app-sign-in/code', {}, { cookie })
  expect(res.status).toBe(200)
  return ((await res.json()) as { code: string }).code
}

const sessionExists = async (id: string) => (await db.select().from(session).where(eq(session.id, id))).length > 0

describe('app sign-in hand-back', () => {
  test('the app redeems the code with its verifier once: a new session, the browser session ends', async () => {
    const { who, verifier, cookie, browserSession } = await browserSignedIn()
    const code = await codeFor(cookie)
    const redeemed = await post('/app-sign-in/redeem', { code, verifier })
    expect(redeemed.status).toBe(200)
    const appCookie = cookiesOf(redeemed)
    expect(appCookie).toContain('session_token')
    expect(await sessionExists(browserSession.id)).toBe(false)
    const me = await appRequest('/api/auth/get-session', { headers: { cookie: appCookie, origin: ORIGIN } })
    expect(((await me.json()) as { user: { id: string } }).user.id).toBe(who.userId)
    // A second redeem of the same code is refused.
    expect((await post('/app-sign-in/redeem', { code, verifier })).status).toBe(401)
  })

  test('another site can neither start, ask for a code nor redeem', async () => {
    expect((await post('/app-sign-in/start', { challenge: sha256(token()) }, { origin: EVIL })).status).toBe(403)
    const { verifier, cookie, browserSession } = await browserSignedIn()
    expect((await post('/app-sign-in/code', {}, { cookie, origin: EVIL })).status).toBe(403)
    const code = await codeFor(cookie)
    expect((await post('/app-sign-in/redeem', { code, verifier }, { origin: EVIL })).status).toBe(403)
    // The refused try did not spend the code, nor end the browser's session.
    expect(await sessionExists(browserSession.id)).toBe(true)
    expect((await post('/app-sign-in/redeem', { code, verifier })).status).toBe(200)
  })

  test('a wrong verifier spends the code: the right one no longer works', async () => {
    const { verifier, cookie, browserSession } = await browserSignedIn()
    const code = await codeFor(cookie)
    expect((await post('/app-sign-in/redeem', { code, verifier: token() })).status).toBe(401)
    expect((await post('/app-sign-in/redeem', { code, verifier })).status).toBe(401)
    expect(await sessionExists(browserSession.id)).toBe(true)
  })

  test('the code is refused once the browser session is signed out', async () => {
    const { verifier, cookie, browserSession } = await browserSignedIn()
    const code = await codeFor(cookie)
    await db.delete(session).where(eq(session.id, browserSession.id))
    const refused = await post('/app-sign-in/redeem', { code, verifier })
    expect(refused.status).toBe(401)
    expect(cookiesOf(refused)).not.toContain('session_token')
  })

  test('a session of the browser from before the start gets no code', async () => {
    const who = await signUp()
    const started = await post('/app-sign-in/start', { challenge: sha256(token()) }, { cookie: who.headers.cookie })
    const cookie = `${cookiesOf(started)}; ${who.headers.cookie}`
    expect((await post('/app-sign-in/code', {}, { cookie })).status).toBe(401)
  })
})

describe('the body limit of every Better Auth request', () => {
  test(`a body over ${AUTH_MAX_BODY_BYTES / 1024} KB is refused before Better Auth reads it; a normal one passes`, async () => {
    const big = await post('/sign-in/email', { email: 'x@linedesk.test', password: 'p'.repeat(AUTH_MAX_BODY_BYTES) })
    expect(big.status).toBe(413)
    const normal = await post('/sign-in/email', { email: 'nobody@linedesk.test', password: 'not-the-password-1' })
    expect(normal.status).not.toBe(413)
  })
})
