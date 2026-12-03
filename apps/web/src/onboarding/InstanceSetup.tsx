// For an instance admin on a fresh install: what the server still lacks, said once, where it matters, as a Note
// (docs/design-principles.md, Messages), from GET /v1/admin/setup-checklist (the same status as Server admin ›
// Providers). The assistant step says why its test call can't connect; the last step says what else is missing or
// failing (email: sign-in codes and call emails). "Open Providers" opens Server admin in place, which comes back to the
// same step (Onboarding.tsx, rule 14). Nothing for everyone else, and no line above every step.
import type { GroupStatus, ProviderGroupId } from '@linedesk/actions'
import { useFormat, useT } from '@linedesk/i18n/react'
import { useEffect, useState } from 'react'
import { loadSetupChecklist } from '../admin/api.ts'
import type { Me } from '../auth.ts'
import { useQuery } from '../cachedQuery.ts'
import { Button, Note } from '../ui/kit.tsx'

/** Cache key of the server's group status (onboarding's notes). */
const SETUP_STATUS = 'admin.setupStatus'

export const isInstanceAdmin = (me: Me) => me.permissions.includes('instance:admin')

/** Server admin's notes in this workspace's onboarding: an instance admin's own server, never a customer's sign-up (billing on). */
export const showsServerNotes = (me: Me) => isInstanceAdmin(me) && !me.workspace?.billingState

/** The address bar's hash, kept up to date. */
export function useHash() {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const onChange = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return hash
}

/** The groups a browser test call needs. */
const CALL_GROUPS: readonly ProviderGroupId[] = ['answering', 'call-audio']

const isMissing = (g: GroupStatus) => g.needed && (g.state === 'missing' || g.state === 'partly')

/**
 * The assistant step's test call can't connect (`blocked`: the voice service isn't ready) or a part it needs is
 * failing: one warning with the parts and the way to them. Waits for the status; a failed read still says the test
 * call can't connect (the voice status says so), only without naming the parts. `voiceNoted`: the Voice section warns
 * that no voice is set up, so answering calls is left to it.
 */
export function TestCallServerNote({ blocked, voiceNoted = false }: { blocked: boolean; voiceNoted?: boolean }) {
  const t = useT()
  const format = useFormat()
  const { data, error } = useQuery(SETUP_STATUS, () => loadSetupChecklist())
  if (!data && !(blocked && error)) return null
  // The Voice section's own warning already says no voice is set up: not said twice.
  const groups = data?.groups.filter(g => CALL_GROUPS.includes(g.id) && !(voiceNoted && g.id === 'answering')) ?? []
  const missing = groups.filter(isMissing)
  const failing = groups.filter(g => g.state === 'failing')
  if (!blocked && !failing.length) return null
  if (voiceNoted && !missing.length && !failing.length) return null
  const text = groupsText({ t, format }, missing, failing) || t('onboarding.instance.callsUnknown')
  return (
    <ServerWarning
      title={t(blocked ? 'onboarding.instance.callsTitle' : 'onboarding.instance.callsFailingTitle')}
      text={text}
      group={(missing[0] ?? failing[0])?.id ?? 'answering'}
    />
  )
}

/**
 * The last step: what else the server lacks for this business, past what its list says (answering calls, the number):
 * email missing or failing (sign-in codes, invitations and call emails), a phone carrier failing. A failed read says so
 * here, with Try again: the one place where not knowing matters.
 */
export function DoneServerNote() {
  const t = useT()
  const format = useFormat()
  const { data, error, reload } = useQuery(SETUP_STATUS, () => loadSetupChecklist())
  if (!data)
    return error ? (
      <Note
        tone="danger"
        title={t('onboarding.instance.checkFailedTitle')}
        action={
          <Button size="sm" onClick={() => void reload()} title={t('onboarding.instance.retryTip')}>
            {t('common.action.tryAgain')}
          </Button>
        }
      />
    ) : null
  const email = data.groups.find(g => g.id === 'email')
  const missing = email && isMissing(email) ? [email] : []
  const failing = data.groups.filter(g => (g.id === 'email' || g.id === 'telephony') && g.state === 'failing')
  if (!missing.length && !failing.length) return null
  const emailAffected = missing.length > 0 || failing.some(g => g.id === 'email')
  return (
    <ServerWarning
      title={t(emailAffected ? 'onboarding.instance.emailTitle' : 'onboarding.instance.carrierTitle')}
      text={groupsText({ t, format }, missing, failing)}
      group={(missing[0] ?? failing[0])!.id}
    />
  )
}

/** "This server has no call audio yet. Answering calls is failing." The group names come from the server, as in Server admin. */
function groupsText(
  { t, format }: { t: ReturnType<typeof useT>; format: ReturnType<typeof useFormat> },
  missing: readonly GroupStatus[],
  failing: readonly GroupStatus[],
) {
  const names = (groups: readonly GroupStatus[]) => groups.map(g => g.label.toLowerCase())
  return [
    missing.length > 0 &&
      t('onboarding.instance.missing', { groups: format.list(names(missing), { type: 'disjunction' }) }),
    failing.length > 0 &&
      t('onboarding.instance.failing', { groups: capitalize(format.list(names(failing))), count: failing.length }),
  ]
    .filter(Boolean)
    .join(' ')
}

/** The warning with "Open Providers": Server admin opens in place at the group and comes back to this step. */
function ServerWarning({ title, text, group }: { title: string; text: string; group: ProviderGroupId }) {
  const t = useT()
  return (
    <Note
      tone="warning"
      title={title}
      action={
        <Button
          size="sm"
          onClick={() => {
            window.location.hash = `#admin/providers/${group}`
          }}
          title={t('onboarding.instance.openTip')}
        >
          {t('onboarding.instance.open')}
        </Button>
      }
    >
      {text}
    </Note>
  )
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
