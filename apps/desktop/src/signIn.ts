// A provider sign-in for the desktop app (the whole flow: apps/api/src/app-sign-in.ts). Google and others refuse
// sign-ins inside an app's window, so it runs in the system's browser, and the one-use code comes back on a loopback
// address only this app listens on (RFC 8252, 7.3): `http://127.0.0.1:<port>/app-sign-in/back?code=…`. The web app in
// the window keeps the PKCE verifier and redeems the code; this side only opens the browser and waits for the address.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** Where the browser page hands the code back (the web app's APP_SIGN_IN_BACK_PATH). */
export const BACK_PATH = '/app-sign-in/back'
/** The browser page of the sign-in (the web app's APP_SIGN_IN_PATH). */
export const START_PATH = '/app-sign-in'
/** A sign-in the person does not finish in this time ends as cancelled. */
const WAIT_MS = 10 * 60 * 1000
/** A one-use code: 32 random bytes, base64url. */
const CODE = /^[A-Za-z0-9_-]{43}$/

export type Waiting = { url: string; done: Promise<string>; cancel: () => void }

/**
 * Whether `address` is the server's own sign-in page with a provider and a challenge, and nothing else: the only page
 * this app opens in the browser for the web app.
 */
export function isStartPage(address: string, server: string): boolean {
  try {
    const url = new URL(address)
    return (
      url.origin === new URL(server).origin &&
      url.pathname === START_PATH &&
      /^[a-z]{2,20}$/.test(url.searchParams.get('provider') ?? '') &&
      /^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('challenge') ?? '') &&
      !url.searchParams.has('port')
    )
  } catch {
    return false
  }
}

/**
 * Listens on a free loopback port, gives the start page with that port, and resolves with the address the browser
 * came back on (with `code`, or `error`). The browser then goes on to the server's note "go back to the app".
 * One request on BACK_PATH ends it; anything else gets 404. Rejects with `cancelled` on `cancel()` or after WAIT_MS.
 */
export async function waitForSignIn(start: string, server: string): Promise<Waiting> {
  let settle: { resolve: (url: string) => void; reject: (e: Error) => void } | undefined
  const done = new Promise<string>((resolve, reject) => {
    settle = { resolve, reject }
  })
  const httpServer: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const code = url.searchParams.get('code')
    // Only the browser page's own hand-back: this address (not another name for it, DNS rebinding), and a code of the
    // right form or an error. Anything else is ignored and the wait goes on (security review of LIN-903, L3).
    const fits = code ? CODE.test(code) : url.searchParams.has('error')
    if (req.method !== 'GET' || url.pathname !== BACK_PATH || req.headers.host !== `127.0.0.1:${port}` || !fits) {
      res.writeHead(404).end()
      return
    }
    const answer = new URL(`http://127.0.0.1:${port}${BACK_PATH}`)
    if (code) answer.searchParams.set('code', code)
    else answer.searchParams.set('error', url.searchParams.get('error') || 'cancelled')
    const note = new URL(BACK_PATH, server)
    note.searchParams.set('desktop', '1')
    res.writeHead(302, { location: note.toString(), 'cache-control': 'no-store' }).end()
    finish()
    settle?.resolve(answer.toString())
  })
  const timer = setTimeout(() => cancel(), WAIT_MS)
  const finish = () => {
    clearTimeout(timer)
    httpServer.close()
  }
  const cancel = () => {
    finish()
    settle?.reject(new Error('cancelled'))
  }
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(0, '127.0.0.1', () => resolve())
  })
  const port = (httpServer.address() as AddressInfo).port
  const url = new URL(start)
  url.searchParams.set('port', String(port))
  return { url: url.toString(), done, cancel }
}
