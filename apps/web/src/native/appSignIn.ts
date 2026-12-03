// A provider sign-in from the Linedesk app (apps/api/src/app-sign-in.ts has the whole flow). In the app: open this
// install's own page in the system's sign-in browser with a PKCE challenge, then redeem the code that comes back. In
// that browser: the provider sign-in, the person's OK, a one-use code for the app, and back to the app with it on the
// server's own https address (a universal link / verified app link only the real app receives). The desktop app
// (apps/desktop) does the same, but its code comes back on a loopback address only it listens on (RFC 8252, 7.3):
// `http://127.0.0.1:<port>/app-sign-in/back?code=…`, the port in the page's address (`port`).
import { auth } from '../auth.ts'
import { desktopApp } from './desktop.ts'
import { LinedeskAuth } from './plugins.ts'

/**
 * The browser page's own path (served like every path, the web app's index.html), and its parameters: the provider to
 * sign in with and the app's challenge, or back from the provider. Not `/`: links to `/` open the app (app links,
 * universal links), which must not catch this page's own redirects.
 */
export const APP_SIGN_IN_PATH = '/app-sign-in'
/** Where the browser hands the code to the app (apps/api/src/app-links.ts lists it for the app). */
export const APP_SIGN_IN_BACK_PATH = '/app-sign-in/back'
const START_PARAM = 'provider'
const DONE_PARAM = 'done'
/** The desktop app's loopback port (its sign-in) and the note it sends the browser to afterwards. */
const PORT_PARAM = 'port'
const DESKTOP_PARAM = 'desktop'
const CHALLENGE_KEY = 'linedesk.appSignInChallenge'

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')

/** 32 random bytes, base64url: the verifier only the app keeps. */
export function newVerifier(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}

/** The challenge the browser page carries: SHA-256 of the verifier (PKCE S256). */
export async function challengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

/** The browser page that signs in with `provider` for the app. */
export function appSignInStartUrl(origin: string, provider: string, challenge: string): string {
  const url = new URL(APP_SIGN_IN_PATH, origin)
  url.searchParams.set(START_PARAM, provider)
  url.searchParams.set('challenge', challenge)
  return url.toString()
}

/** What the system browser ended on: the code for the app, or the provider's error code. */
export function readAppReturn(address: string): { code: string } | { error: string } {
  const url = new URL(address)
  const code = url.searchParams.get('code')
  if (code && /^[A-Za-z0-9_-]{43}$/.test(code)) return { code }
  return { error: url.searchParams.get('error') || 'cancelled' }
}

/**
 * In the app: the provider sign-in in the system browser, then the session for this web view. Resolves with an error
 * code for the sign-in page (cancelled, the provider's own code, or APP_SIGN_IN_REFUSED), or nothing when signed in.
 * The desktop app opens the browser and waits on its loopback port; the phone apps use their sign-in browser.
 */
export async function nativeProviderSignIn(provider: string): Promise<{ error?: string }> {
  const verifier = newVerifier()
  const start = appSignInStartUrl(window.location.origin, provider, await challengeOf(verifier))
  const desktop = desktopApp()
  let back: { url: string }
  try {
    back = desktop
      ? await desktop.signIn(start)
      : await LinedeskAuth.start({ url: start, callbackPath: APP_SIGN_IN_BACK_PATH })
  } catch {
    return { error: 'cancelled' }
  }
  const answer = readAppReturn(back.url)
  if ('error' in answer) return { error: answer.error }
  const res = await fetch('/api/auth/app-sign-in/redeem', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: answer.code, verifier }),
  })
  return res.ok ? {} : { error: 'APP_SIGN_IN_REFUSED' }
}

// --- In the system browser -------------------------------------------------------------------------------------------

/** `port`: the desktop app's loopback port, null for the phone apps. */
export type AppSignInPage =
  | { step: 'start'; provider: string; challenge: string; port: number | null }
  | { step: 'done'; error: string | null; port: number | null }
  | { step: 'back'; desktop: boolean }

type Nav = Pick<Navigator, 'userAgent' | 'maxTouchPoints'>

/**
 * A browser of a computer (macOS, Windows, Linux), where the desktop app runs: not a phone or tablet. On a phone another
 * app could listen on a loopback port and start a sign-in with its own challenge and `port`, so there the code only
 * ever goes to the app's verified https address (security review of LIN-903, M1).
 */
export function computerBrowser(nav: Nav | undefined = typeof navigator === 'undefined' ? undefined : navigator) {
  if (!nav) return false
  const ua = nav.userAgent
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return false
  if (/Macintosh/.test(ua)) return nav.maxTouchPoints <= 1 // an iPad asks for the desktop site as a Mac with touch
  if (/Windows NT/.test(ua)) return true
  // Linux and ChromeOS without touch: an Android tablet asking for the desktop site says "Linux" too.
  return /Linux|CrOS/.test(ua) && nav.maxTouchPoints <= 1
}

/** A loopback port the desktop app can listen on (not a privileged one), only in a computer's browser. */
function readPort(params: URLSearchParams, nav?: Nav): number | null {
  if (!computerBrowser(nav)) return null
  const raw = params.get(PORT_PARAM)
  if (!raw || !/^\d{4,5}$/.test(raw)) return null
  const port = Number(raw)
  return port >= 1024 && port <= 65535 ? port : null
}

/** Whether this page load is the app's sign-in in the system browser, and which step. */
export function readAppSignInPage(
  location: Pick<Location, 'pathname' | 'search'> = window.location,
  nav?: Nav,
): AppSignInPage | null {
  // The app did not take the hand-back address (not installed, or opened in another browser): only a note.
  // The desktop app took it and sent the browser here (`desktop=1`): only a note to go back to the app.
  if (location.pathname === APP_SIGN_IN_BACK_PATH)
    return { step: 'back', desktop: new URLSearchParams(location.search).has(DESKTOP_PARAM) }
  if (location.pathname !== APP_SIGN_IN_PATH) return null
  const params = new URLSearchParams(location.search)
  const provider = params.get(START_PARAM)
  const challenge = params.get('challenge')
  const port = readPort(params, nav)
  if (provider && challenge && /^[a-z]{2,20}$/.test(provider) && /^[A-Za-z0-9_-]{43}$/.test(challenge))
    return { step: 'start', provider, challenge, port }
  if (params.has(DONE_PARAM)) return { step: 'done', error: params.get('error'), port }
  return null
}

const postJson = (path: string, body: object) =>
  fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

/**
 * Step 1 in the browser: the server keeps the challenge with the time (a cookie of this browser), then the provider.
 * The desktop app's port rides along in the address the provider comes back to.
 */
export async function startProviderForApp(
  provider: string,
  challenge: string,
  port: number | null = null,
): Promise<{ error?: string }> {
  const started = await postJson('/api/auth/app-sign-in/start', { challenge }).catch(() => null)
  if (!started?.ok) return { error: 'APP_SIGN_IN_REFUSED' }
  const back = `${window.location.origin}${APP_SIGN_IN_PATH}?${DONE_PARAM}=1${port ? `&${PORT_PARAM}=${port}` : ''}`
  const res = await auth.signIn.social({ provider, callbackURL: back, errorCallbackURL: back })
  return res.error ? { error: res.error.code ?? 'failed' } : {}
}

/**
 * The address that hands the browser back to the app (with a code, or with what went wrong): the server's own https
 * address for the phone apps, the loopback port for the desktop app (only ever 127.0.0.1).
 */
export function appReturnUrl(
  answer: { code: string } | { error: string },
  port: number | null = null,
  origin = window.location.origin,
) {
  const url = new URL(APP_SIGN_IN_BACK_PATH, port ? `http://127.0.0.1:${port}` : origin)
  if ('code' in answer) url.searchParams.set('code', answer.code)
  else url.searchParams.set('error', answer.error)
  return url.toString()
}

/** Step 2, back from the provider: who signed in, for the person to confirm. Null when nobody is (it failed). */
export async function signedInEmail(): Promise<string | null> {
  const res = await fetch('/api/auth/get-session', { credentials: 'include' }).catch(() => null)
  const body = (await res?.json().catch(() => null)) as { user?: { email?: unknown } } | null
  return typeof body?.user?.email === 'string' ? body.user.email : null
}

/**
 * Step 3, after the person's OK: a one-use code for the app (the server ends this browser's session when the app
 * redeems it). Resolves with the address that returns to the app.
 */
export async function codeForApp(port: number | null = null): Promise<string> {
  const res = await postJson('/api/auth/app-sign-in/code', {}).catch(() => null)
  const body = (await res?.json().catch(() => null)) as { code?: unknown } | null
  return typeof body?.code === 'string'
    ? appReturnUrl({ code: body.code }, port)
    : appReturnUrl({ error: 'APP_SIGN_IN_REFUSED' }, port)
}
