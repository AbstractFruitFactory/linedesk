// Server admin › Sign-up & access (the nav groups, 2026-11-24; lines as on Features since 2026-11-26): under Sign-up
// whether it is open, the countries and the limits; under Emails the setup emails and the personal email from a
// founder; under Partners the protected names. Each is one line with its state; Change opens its card in place.
import { useT } from '@linedesk/i18n/react'
import { useQuery } from '../cachedQuery.ts'
import { useSupportAccess } from '../supportAccess.ts'
import { KEPT, loadSelfServe, SELF_SERVE, SelfServeCard, SignupRulesCard } from './Billing.tsx'
import { FeatureLine, LineGroup, type LineState, onOff, useOpenLines } from './FeatureLine.tsx'
import type { Notify } from './notify.ts'
import {
  FOUNDER_EMAIL,
  FounderEmail,
  loadFounderEmail,
  loadSetupEmails,
  SETUP_EMAILS,
  SetupEmails,
} from './Onboarding.tsx'
import { loadProtectedNames, PROTECTED_NAMES, ProtectedNames } from './ProtectedNames.tsx'
import { loadSignupAccess, SIGNUP_ACCESS, SignupAccess } from './SignupAccess.tsx'

type LineId = 'selfServe' | 'countries' | 'limits' | 'setupEmails' | 'founderEmail' | 'protectedNames'

export function SignupAccessPage({ notify }: { notify: Notify }) {
  const t = useT()
  const line = useOpenLines<LineId>()
  const selfServe = useQuery(SELF_SERVE, loadSelfServe, KEPT).data
  const access = useQuery(SIGNUP_ACCESS, loadSignupAccess).data
  const setupEmails = useQuery(SETUP_EMAILS, loadSetupEmails).data
  const founder = useQuery(FOUNDER_EMAIL, loadFounderEmail).data
  // Support access cannot read the protected names (ProtectedNames says so when opened).
  const names = useQuery(useSupportAccess() ? null : PROTECTED_NAMES, loadProtectedNames).data

  // Switched on but still closed (a key or the terms missing) needs the admin: red, as on the card.
  const selfServeState: LineState = selfServe
    ? {
        text: t(selfServe.open ? 'admin.bills.selfServe.state.open' : 'admin.bills.selfServe.state.closed'),
        on: selfServe.open,
        danger: selfServe.on && !selfServe.open,
      }
    : null
  const open = access?.countries.filter(c => c.mode === 'open').length ?? 0
  const invited = access?.countries.filter(c => c.mode === 'invited').length ?? 0
  const countriesState: LineState = access
    ? {
        text: invited
          ? t('admin.signupPage.countries.stateInvited', { open, invited })
          : t('admin.signupPage.countries.state', { open }),
        on: open + invited > 0,
      }
    : null
  const limitsState: LineState = selfServe
    ? selfServe.rules.turnstile
      ? { text: t('admin.signupPage.limits.botCheckOn'), on: true }
      : { text: t('admin.signupPage.limits.botCheckOff'), on: false, danger: true }
    : null
  const founderState: LineState = founder
    ? founder.sender
      ? { text: founder.sender.name, on: true }
      : { text: t('admin.features.off'), on: false }
    : null
  const namesState: LineState = names
    ? { text: t('admin.signupPage.names.state', { count: names.names.length }), on: names.names.length > 0 }
    : null

  return (
    <>
      <LineGroup>{t('admin.signupPage.group.signup')}</LineGroup>
      <FeatureLine
        title={t('admin.bills.selfServe.switch')}
        summary={t('admin.signupPage.selfServe.summary')}
        state={selfServeState}
        {...line('selfServe')}
      >
        <SelfServeCard notify={notify} />
      </FeatureLine>
      <FeatureLine
        title={t('admin.system.signupAccess.title')}
        summary={t('admin.signupPage.countries.summary')}
        help={t('admin.system.signupAccess.help')}
        state={countriesState}
        {...line('countries')}
      >
        <SignupAccess />
      </FeatureLine>
      <FeatureLine
        title={t('admin.bills.signupRules.title')}
        summary={t('admin.signupPage.limits.summary')}
        state={limitsState}
        {...line('limits')}
      >
        <SignupRulesCard notify={notify} />
      </FeatureLine>
      <LineGroup>{t('admin.signupPage.group.emails')}</LineGroup>
      <FeatureLine
        title={t('admin.onboarding.setupEmails')}
        summary={t('admin.signupPage.setupEmails.summary')}
        help={t('admin.onboarding.setupEmailsHelp', { partner: setupEmails?.partnerDirectoryUrl ? 'yes' : 'no' })}
        state={onOff(setupEmails?.on, t)}
        {...line('setupEmails')}
      >
        <SetupEmails />
      </FeatureLine>
      <FeatureLine
        title={t('admin.onboarding.founderEmail')}
        summary={t('admin.signupPage.founderEmail.summary')}
        help={t('admin.onboarding.founderEmailHelp')}
        state={founderState}
        {...line('founderEmail')}
      >
        <FounderEmail />
      </FeatureLine>
      <LineGroup>{t('admin.signupPage.group.partners')}</LineGroup>
      <FeatureLine
        title={t('admin.partners.protected.title')}
        summary={t('admin.signupPage.names.summary')}
        state={namesState}
        {...line('protectedNames')}
      >
        <ProtectedNames notify={notify} />
      </FeatureLine>
    </>
  )
}
