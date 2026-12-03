// The files that let links to this install open its iOS and Android app (apps/mobile) instead of the browser: Apple's
// apple-app-site-association (universal links, and the app's passkeys for this domain) and Android's assetlinks.json
// (app links). The start page (`/`, where every email link points: `/#call/…`, `/?invite=…`) and the sign-in hand-back
// (`/app-sign-in/back`, apps/api/src/app-sign-in.ts: only the real app may receive its code) open the app; the API,
// the sign-in pages (`/app-sign-in`, provider callbacks) and Stripe's return stay in the browser.
// Off (404) until the install names its app: Linedesk Cloud sets MOBILE_IOS_APP_IDS (team ID and bundle ID) and
// MOBILE_ANDROID_APP (package and the SHA-256 fingerprints of its signing keys); a self-hosted install has no app.
import type { Hono } from 'hono'

type Env = Record<string, string | undefined>

const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map(v => v.trim())
    .filter(Boolean)

/** `GSQ3VDC7Y2.ai.linedesk.app`: a team ID, a dot, a bundle ID. */
const IOS_APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/
/** `ai.linedesk.app:AB:CD:…` (32 bytes of hex pairs), one or more fingerprints after the package. */
const ANDROID_PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/

export function appleAppSiteAssociation(env: Env = process.env) {
  const appIDs = list(env.MOBILE_IOS_APP_IDS).filter(id => IOS_APP_ID.test(id))
  if (!appIDs.length) return null
  return {
    applinks: {
      details: [
        {
          appIDs,
          components: [{ '/': '/' }, { '/': '/app-sign-in/back' }],
        },
      ],
    },
    webcredentials: { apps: appIDs },
  }
}

/** MOBILE_ANDROID_APP: `<package>|<fingerprint>[|<fingerprint>…]` (the upload key's and Google Play's signing key's). */
export function androidAssetLinks(env: Env = process.env) {
  const [pkg, ...prints] = (env.MOBILE_ANDROID_APP ?? '').split('|').map(v => v.trim())
  const fingerprints = prints.map(p => p.toUpperCase()).filter(p => FINGERPRINT.test(p))
  if (!pkg || !ANDROID_PACKAGE.test(pkg) || !fingerprints.length) return null
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fingerprints },
    },
  ]
}

export function registerAppLinkRoutes(app: Hono<any>) {
  app.get('/.well-known/apple-app-site-association', c => {
    const body = appleAppSiteAssociation()
    if (!body) return c.notFound()
    c.header('cache-control', 'public, max-age=3600')
    return c.json(body)
  })
  app.get('/.well-known/assetlinks.json', c => {
    const body = androidAssetLinks()
    if (!body) return c.notFound()
    c.header('cache-control', 'public, max-age=3600')
    return c.json(body)
  })
}
