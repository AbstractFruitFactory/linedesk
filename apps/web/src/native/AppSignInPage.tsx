// The page the Linedesk app opens in the system's sign-in browser (native/appSignIn.ts): straight on to the provider;
// back from it, who signed in and the person's OK; then the hand-back to the app. Shown in place of the whole web app.
// The OK is a tap on purpose: no code ever leaves without it, and on Android a tap lets the verified link open the app.
import { useT } from '@linedesk/i18n/react'
import { useEffect, useState } from 'react'
import { WaitLine } from '../shell/SignedInAuthPage.tsx'
import { AuthError } from '../ui/AuthError.tsx'
import { AuthPage, Button } from '../ui/kit.tsx'
import {
  type AppSignInPage as Page,
  appReturnUrl,
  codeForApp,
  signedInEmail,
  startProviderForApp,
} from './appSignIn.ts'

/** Each step runs once per page load, also when React runs the effect twice (StrictMode). */
let started: Promise<{ error?: string }> | null = null
let looked: Promise<string | null> | null = null

type View = { wait: true } | { failed: string } | { confirm: string } | { back: true }

export function AppSignInPage({ page }: { page: Page }) {
  const t = useT()
  const [view, setView] = useState<View>(page.step === 'back' ? { back: true } : { wait: true })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let left = false
    void (async () => {
      if (page.step === 'start') {
        started ??= startProviderForApp(page.provider, page.challenge)
        const { error } = await started
        if (error && !left) setView({ failed: appReturnUrl({ error }) })
      } else if (page.step === 'done') {
        if (page.error) return setView({ failed: appReturnUrl({ error: page.error }) })
        looked ??= signedInEmail()
        const email = await looked
        if (left) return
        setView(email ? { confirm: email } : { failed: appReturnUrl({ error: 'APP_SIGN_IN_REFUSED' }) })
      }
    })()
    return () => {
      left = true
    }
  }, [page])

  const confirm = async () => {
    setBusy(true)
    window.location.href = await codeForApp()
  }

  return (
    <AuthPage>
      <div className="auth-card">
        <h1>{t('auth.appSignIn.title')}</h1>
        {'wait' in view && <WaitLine />}
        {'confirm' in view && (
          <>
            <p className="auth-note">{t('auth.appSignIn.confirm', { email: view.confirm })}</p>
            <Button variant="primary" size="lg" busy={busy} onClick={() => void confirm()}>
              {t('auth.appSignIn.continue')}
            </Button>
            <a className="auth-switch auth-more" href={appReturnUrl({ error: 'cancelled' })}>
              {t('common.action.cancel')}
            </a>
          </>
        )}
        {'failed' in view && (
          <>
            <AuthError message={t('auth.appSignIn.failed')} />
            <a className="k-btn k-btn-primary k-btn-lg" href={view.failed}>
              <span>{t('auth.appSignIn.back')}</span>
            </a>
          </>
        )}
        {'back' in view && <p className="auth-note">{t('auth.appSignIn.openApp')}</p>}
      </div>
    </AuthPage>
  )
}
