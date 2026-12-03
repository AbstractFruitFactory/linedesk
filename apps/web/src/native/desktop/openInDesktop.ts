// Links from emails in the desktop app (apps/desktop). Emails link to the server's https pages, which open in the
// browser; a person who uses the desktop app turns on "Open links in the desktop app" in this browser (User settings ›
// Profile, Preferences), and from then on a page that came from outside (a link in an email or another app, not a
// click inside Linedesk) goes on to the app as `linedesk://open/<the same page>`, while this tab says so and offers to
// stay. The app opens only the start page with its page in the hash (apps/desktop/src/links.ts pageForLink).
import { isDesktopApp } from './bridge.ts'
import { isNativeApp } from '../mobile/platform.ts'

const SETTING_KEY = 'linedesk.openLinksInDesktop'
/** This tab stays in the browser (the person chose "Open here instead"). */
const STAY_KEY = 'linedesk.stayInBrowser'

const read = (store: () => Storage, key: string) => {
  try {
    return store().getItem(key)
  } catch {
    return null
  }
}

/** A browser on a Mac or a Windows PC, where the desktop app can be installed (not a phone, not an iPad, not in an app). */
export function canOpenInDesktop(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): boolean {
  if (isNativeApp() || isDesktopApp()) return false
  const mac = /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints <= 1
  const windows = /Windows NT/.test(nav.userAgent)
  return mac || windows
}

export const opensLinksInDesktop = () => read(() => window.localStorage, SETTING_KEY) === '1'

export function setOpensLinksInDesktop(on: boolean) {
  try {
    if (on) window.localStorage.setItem(SETTING_KEY, '1')
    else window.localStorage.removeItem(SETTING_KEY)
  } catch {
    // Private mode: links keep opening here.
  }
}

/** "Open here instead": this tab stays (also after the reload it does). */
export function stayInBrowser() {
  try {
    window.sessionStorage.setItem(STAY_KEY, '1')
  } catch {
    // Without storage the reload asks again; the link below the note still works.
  }
}

type PageLoad = {
  location: Pick<Location, 'origin' | 'pathname' | 'search' | 'hash'>
  /** How this page load started (PerformanceNavigationTiming.type). */
  navigation: string | undefined
  referrer: string
}

/** The `linedesk://` link for a page, when its start page shows a page (`/#call/…`). */
export function desktopLink(location: Pick<Location, 'pathname' | 'search' | 'hash'>): string | null {
  if (location.pathname !== '/' || location.hash.length < 2) return null
  return `linedesk://open/${location.search}${location.hash}`
}

/**
 * The link to hand this page load to the desktop app, or null to stay: the setting is on, this tab did not choose to
 * stay, and the page came from outside (a new navigation, not a reload, not from a Linedesk page) to a page of the app.
 */
export function desktopLinkForPageLoad(load: PageLoad, setting = opensLinksInDesktop()): string | null {
  if (!setting || read(() => window.sessionStorage, STAY_KEY) === '1') return null
  if (load.navigation !== 'navigate') return null
  try {
    if (load.referrer && new URL(load.referrer).origin === load.location.origin) return null
  } catch {
    // An unreadable referrer counts as outside.
  }
  return desktopLink(load.location)
}

/** This page load's link for the desktop app, when it should go there (main.tsx, before the app starts). */
export function desktopLinkHere(): string | null {
  if (!canOpenInDesktop()) return null
  const entry = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined
  return desktopLinkForPageLoad({ location: window.location, navigation: entry?.type, referrer: document.referrer })
}
