/**
 * User settings › Profile, under the profile card (LIN-837; Preferences was a section of its own): Language
 * (docs/translations.md, "Levels"), the member's own UI language, Automatic by default, as a line like Server admin ›
 * Features; when the browser's first language is one Linedesk doesn't have, a note offers to ask for it. Below it, in a
 * workspace, the member's own notifications there (settings/Notifications.tsx) in a card of their own.
 * `#account/profile/language` opens the language line; `#account/preferences` and `#account/notifications` open here.
 */
import { PSEUDO_LOCALE } from '@linedesk/i18n'
import { useT } from '@linedesk/i18n/react'
import { useEffect, useState } from 'react'
import { brandName } from '../../brand.ts'
import { activate } from '../../i18n/index.tsx'
import {
  AUTOMATIC,
  choiceOf,
  type LanguageChoice,
  LanguageSelect,
  useLanguageOptions,
} from '../../i18n/LanguageSelect.tsx'
import { browserLanguages, missingBrowserLanguage } from '../../i18n/locale.ts'
import { chooseLocale } from '../../i18n/user.ts'
import { desktopApp } from '../../native/desktop/bridge.ts'
import { canOpenInDesktop, opensLinksInDesktop, setOpensLinksInDesktop } from '../../native/desktop/openInDesktop.ts'
import { Switch } from '../../ui/controls.tsx'
import { FeatureLine, LineGroup } from '../../ui/FeatureLine.tsx'
import { Button, Note } from '../../ui/kit.tsx'
import { SettingRow } from '../../ui/SettingRow.tsx'
import { Notifications } from '../Notifications.tsx'

const DISMISSED_KEY = 'linedesk.languageNoteDismissed'
/** Where people ask for a new language: the issue form, with the language filled in. */
export const LANGUAGE_REQUEST_URL = 'https://github.com/linedesk/linedesk/issues/new?template=language_request.yml'

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

/** The language's own name ("Italiano" for it-IT), else the tag. */
function ownName(tag: string): string {
  try {
    const name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag)
    return name ? name.charAt(0).toLocaleUpperCase(tag) + name.slice(1) : tag
  } catch {
    return tag
  }
}

/** "Linedesk isn't available in Italiano yet. Ask for it", once per browser until dismissed. */
function MissingLanguageNote() {
  const t = useT()
  const missing = missingBrowserLanguage(browserLanguages())
  const [dismissed, setDismissed] = useState(readDismissed)
  if (!missing || dismissed === missing) return null
  const language = ownName(missing)
  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISSED_KEY, missing)
    } catch {
      // Private mode: it shows again next time.
    }
    setDismissed(missing)
  }
  const url = `${LANGUAGE_REQUEST_URL}&language=${encodeURIComponent(`${language} (${missing})`)}`
  return (
    <Note
      tone="info"
      action={
        <Button size="sm" variant="ghost" onClick={dismiss}>
          {t('account.language.dismiss')}
        </Button>
      }
    >
      {t('account.language.missing', { brand: brandName(), language })}{' '}
      <a href={url} target="_blank" rel="noopener noreferrer">
        {t('account.language.ask')}
      </a>
    </Note>
  )
}

/**
 * In a browser on a Mac or a Windows PC: links from emails open in the desktop app (native/desktop/openInDesktop.ts). Kept in
 * this browser, not on the account: another computer may not have the app.
 */
function DesktopLinks() {
  const t = useT()
  const [on, setOn] = useState(opensLinksInDesktop)
  if (!canOpenInDesktop()) return null
  const change = (next: boolean) => {
    setOpensLinksInDesktop(next)
    setOn(next)
  }
  return (
    <section className="k-card ac-desktop-links" aria-label={t('account.desktopLinks.title')}>
      <SettingRow
        title={t('account.desktopLinks.title')}
        description={t('account.desktopLinks.description', { brand: brandName() })}
        control={<Switch label={t('account.desktopLinks.title')} on={on} onChange={change} />}
      />
    </section>
  )
}

/**
 * In the desktop app: whether it opens when the person signs in to the computer (on from the first start, so calls
 * notify; apps/desktop/src/install.ts). Hidden where the app cannot say (a development build).
 */
function OpenAtLogin() {
  const t = useT()
  const desktop = desktopApp()
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    void desktop
      ?.getOpenAtLogin()
      .then(setOn)
      .catch(() => setOn(null))
  }, [desktop])
  if (!desktop || on === null) return null
  const change = (next: boolean) => {
    setOn(next)
    void desktop.setOpenAtLogin(next).catch(() => setOn(!next))
  }
  return (
    <section className="k-card ac-desktop-links" aria-label={t('account.desktopApp.openAtLogin')}>
      <SettingRow
        title={t('account.desktopApp.openAtLogin')}
        description={t('account.desktopApp.openAtLoginDescription', { brand: brandName() })}
        control={<Switch label={t('account.desktopApp.openAtLogin')} on={on} onChange={change} />}
      />
    </section>
  )
}

/**
 * `saved`: reloads the account, so the choice shows when the page opens again. `hasWorkspace`: false on the screen
 * without a workspace (NoWorkspace.tsx), which has no notifications to set. `languageOpen`: a link to the language
 * (`#account/profile/language`, ⌘K "Change language") opens its line.
 */
export function Preferences({
  locale,
  saved,
  hasWorkspace,
  languageOpen = false,
}: {
  locale: string | null | undefined
  saved: () => void
  hasWorkspace: boolean
  languageOpen?: boolean
}) {
  const t = useT()
  const [choice, setChoice] = useState<LanguageChoice>(() => choiceOf(locale))
  const [open, setOpen] = useState(languageOpen)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const shown = useLanguageOptions(true).find(option => option.value === choice)?.label ?? choice
  const pick = async (next: LanguageChoice) => {
    const before = choice
    setChoice(next)
    setError(null)
    // The pseudo-locale (development only) is for this browser, never saved on the account.
    if (next === PSEUDO_LOCALE) return activate(PSEUDO_LOCALE, { remember: false })
    setBusy(true)
    try {
      await chooseLocale(next === AUTOMATIC ? null : next)
      saved()
    } catch {
      setChoice(before)
      setError(t('account.language.saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <LineGroup>{t('account.nav.preferences.label')}</LineGroup>
      <MissingLanguageNote />
      <FeatureLine
        title={t('common.language.label')}
        summary={t('account.language.summary')}
        help={t('account.language.help', { brand: brandName() })}
        state={{ text: shown, on: false, value: true }}
        open={open}
        onToggle={() => setOpen(o => !o)}
      >
        <LanguageSelect
          id="ac-language"
          value={choice}
          onChange={next => void pick(next)}
          withAutomatic
          disabled={busy}
        />
        {error && <Note tone="danger">{error}</Note>}
      </FeatureLine>
      <DesktopLinks />
      <OpenAtLogin />
      {hasWorkspace && (
        <>
          <LineGroup>{t('account.nav.notifications.label')}</LineGroup>
          <section className="k-card ac-notify-card" aria-label={t('account.nav.notifications.label')}>
            <Notifications />
          </section>
        </>
      )}
    </>
  )
}
