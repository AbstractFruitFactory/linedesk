// What the web app does once at start inside the Linedesk app (apps/mobile): the status bar, the splash screen, the
// Android back button, links from emails (universal links / app links) and the page's edges around the notch.
// Nothing here runs in a browser.
import { APP_SIGN_IN_BACK_PATH } from './appSignIn.ts'
import { App, Keyboard, SplashScreen, StatusBar } from './plugins.ts'
import { nativePlatform } from './platform.ts'

/**
 * A link to the app's own server that should show here: any but the sign-in hand-back, which belongs to the sign-in
 * that waits for it (native/appSignIn.ts). Links elsewhere open in the system browser (Capacitor's default).
 */
const pageToOpen = (url: string) => {
  try {
    const u = new URL(url)
    return u.origin === window.location.origin && u.pathname !== APP_SIGN_IN_BACK_PATH
  } catch {
    return false
  }
}

/**
 * Android's back button: first closes what is open on top (a dialog, a menu, the navigation drawer: they all close on
 * Escape), then goes back in the app's history, and at the start puts the app in the background like other apps.
 */
function onBack(canGoBack: boolean) {
  const open = document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], .nav-drawer.is-open')
  if (open) {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    return
  }
  if (canGoBack && window.history.length > 1) window.history.back()
  else void App.minimizeApp()
}

export function startNativeApp() {
  const platform = nativePlatform()
  if (!platform) return
  const root = document.documentElement
  root.classList.add('native-app', `native-${platform}`)
  // The page reaches under the status bar and the home indicator; the CSS keeps content inside the safe area.
  const viewport = document.querySelector('meta[name="viewport"]')
  viewport?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover')

  void StatusBar.setStyle({ style: 'LIGHT' }).catch(() => {})
  if (platform === 'android') {
    void StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {})
    void StatusBar.setBackgroundColor({ color: '#FAFAF8' }).catch(() => {})
    void App.addListener('backButton', ({ canGoBack }) => onBack(canGoBack))
  } else {
    // Above the keyboard: the "Done" bar iOS adds over forms.
    void Keyboard.setAccessoryBarVisible({ isVisible: true }).catch(() => {})
  }
  // A link from an email (https://app…/#call/…) opened the app: show that page.
  void App.addListener('appUrlOpen', ({ url }) => {
    if (pageToOpen(url) && url !== window.location.href) window.location.href = url
  })
}

/** After the first paint of the app: the splash screen goes. */
export function nativeAppReady() {
  if (!nativePlatform()) return
  void SplashScreen.hide({ fadeOutDuration: 150 }).catch(() => {})
}
