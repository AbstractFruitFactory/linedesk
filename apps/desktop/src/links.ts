// Which addresses the Linedesk window may show, and what a `linedesk://` link opens. Pure functions, no Electron, so
// they are tested on their own (links.test.ts).

/** The scheme the app registers with the system: `linedesk://open/#call/…` opens that page of the app's server. */
export const PROTOCOL = 'linedesk'

/**
 * Sites whose pages the web app sends the window to and that lead back to the server, which needs the window's
 * session there: Stripe Checkout and its billing portal, and the consent pages of the calendars and integrations
 * (`apps/api`: their authorize addresses). Exact hosts, and only the sign-in paths where a site carries anyone's pages
 * (security review of LIN-903). Every other site opens in the browser,
 * so the window, which has no address bar, never shows a page that could pass for Linedesk's (security review of
 * LIN-903, L1). The window sends Electron's own user agent, so a provider that refuses embedded windows can say so.
 */
export const IN_WINDOW_SITES: readonly { host: string | RegExp; path?: RegExp }[] = [
  { host: 'checkout.stripe.com' },
  { host: 'billing.stripe.com' },
  { host: 'accounts.google.com' },
  { host: 'login.microsoftonline.com' },
  { host: 'login.live.com' },
  { host: 'appleid.apple.com' },
  // GitHub's sign-in and consent only: other github.com pages carry anyone's content.
  { host: 'github.com', path: /^\/(login|session|sessions)(\/|$)/ },
  { host: 'auth.calendly.com' },
  { host: 'calendly.com', path: /^\/(login|oauth)(\/|$)/ },
  { host: 'app.cal.com' },
  { host: 'app.hubspot.com' },
  { host: 'slack.com' },
  { host: 'api.getjobber.com' },
  { host: 'secure.getjobber.com' },
  { host: 'admin.shopify.com' },
  { host: 'accounts.shopify.com' },
  // A shop's own domain: only its admin's consent page (the rest is the shop's storefront, anyone's HTML).
  { host: /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, path: /^\/admin\/oauth\// },
  { host: 'openrouter.ai' },
  { host: /^accounts\.zoho\.(com|eu|in|com\.au|jp|sa)$/ },
  { host: 'accounts.zohocloud.ca' },
]

const inWindowSite = (url: URL) =>
  IN_WINDOW_SITES.some(
    site =>
      (typeof site.host === 'string' ? url.hostname === site.host : site.host.test(url.hostname)) &&
      (!site.path || site.path.test(url.pathname)),
  )

/**
 * Where an address goes when the window would navigate to it:
 * - `app`: the server's own pages, and the https pages of IN_WINDOW_SITES.
 * - `external`: other http(s) pages, mail and phone links: the system's browser and apps.
 * - `block`: anything else (file:, javascript:, data:, another app's scheme).
 */
export function navigationTarget(address: string, server: string): 'app' | 'external' | 'block' {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return 'block'
  }
  if (url.origin === new URL(server).origin) return 'app'
  if (url.protocol === 'https:' && inWindowSite(url)) return 'app'
  if (['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol)) return 'external'
  return 'block'
}

/**
 * A page opened in a new window (a link with target=_blank, window.open): the server's own pages open in another
 * Linedesk window, http(s) pages of other sites, mail and phone links in the system's apps, nothing else.
 */
export function newWindowTarget(address: string, server: string): 'app' | 'external' | 'block' {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return 'block'
  }
  if (url.origin === new URL(server).origin) return 'app'
  if (['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol)) return 'external'
  return 'block'
}

/**
 * The server page a link opens in the app: `linedesk://open/#call/…` (from the web app's "Open in the desktop app")
 * and the server's own `https://…/#call/…` (a link given to the app on the command line). Only the start page with
 * its page in the hash, like the links in emails, and like the mobile app (apps/web/src/native/mobile/init.ts pageToOpen).
 * Null for anything else.
 */
export function pageForLink(link: string, server: string): string | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  const origin = new URL(server).origin
  if (url.protocol === `${PROTOCOL}:`) {
    if (url.hostname !== 'open' || (url.pathname !== '' && url.pathname !== '/')) return null
  } else if (url.origin !== origin || url.pathname !== '/') return null
  const page = new URL('/', origin)
  page.search = url.search
  page.hash = url.hash
  return page.toString()
}

/** The first `linedesk://` link among a process's arguments (Windows passes a clicked link that way). */
export const linkInArgs = (args: readonly string[]) => args.find(a => a.startsWith(`${PROTOCOL}://`)) ?? null
