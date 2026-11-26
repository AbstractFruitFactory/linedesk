// Onboarding's parts (LIN-747: no section of its own any more). The workspaces at risk, a view of Server admin ›
// Workspaces: added a while ago and no real call has reached their assistant yet. Each shows the setup milestones it
// reached and when, so we see where it stopped, and the owner to write to. Read-only: hands-on help comes from
// partners, not from us. The setup emails and the founder's email are set under Sign-up & access. The funnel is on the
// Overview (Funnel.tsx), the setup reports in the Audit log.
import type { FounderEmailData, SetupEmailsData } from '@linedesk/actions'
import { type MessageKey, msg } from '@linedesk/i18n'
import { T, useT } from '@linedesk/i18n/react'
import { appLink } from '../ui/AppLink.tsx'
import { useMemo, useState } from 'react'
import { setQueryData, useQuery } from '../cachedQuery.ts'
import { fmt } from '../i18n/format.ts'
import { Switch } from '../ui/controls.tsx'
import { FilterChip, FilterChips } from '../ui/FilterChips.tsx'
import { Card, Input, onSaveKey, SaveBar } from '../ui/form.tsx'
import { Loading, Skeleton, SkeletonRows } from '../ui/LoadStates.tsx'
import { SettingRow } from '../ui/SettingRow.tsx'
import { AdminList, type Column, type ListKeys } from './AdminList.tsx'
import { type AtRiskWorkspace, loadAtRisk, runAdmin } from './api.ts'
import { day, when } from './parts.tsx'

export const SETUP_EMAILS = 'admin.setupEmails'
export const loadSetupEmails = async () => (await runAdmin('setupEmails.get', {})) as SetupEmailsData

/**
 * The one line under the switch while email is not connected (only the log, or nowhere): no setup email goes out
 * then, so it cannot be turned on; one already on can still be turned off.
 */
function notConnectedLine(on: boolean): MessageKey {
  return on ? msg('admin.onboarding.emailNotConnectedOnLink') : msg('admin.onboarding.emailNotConnectedOffLink')
}
/** That line, "Providers" a link to the email providers. */
const NotConnected = ({ on }: { on: boolean }) => (
  <T k={notConnectedLine(on)} values={{ link: appLink('#admin/providers/email') }} />
)

export function SetupEmails() {
  const t = useT()
  const query = useQuery(SETUP_EMAILS, loadSetupEmails)
  const [problem, setProblem] = useState<string | null>(null)
  const data = query.data
  const on = data?.on ?? false
  const note = data && !data.emailConnected ? notConnectedLine(on) : null
  async function change(next: boolean) {
    if (!data) return
    setProblem(null)
    setQueryData<SetupEmailsData | undefined>(SETUP_EMAILS, { ...data, on: next })
    try {
      await runAdmin('setupEmails.set', { on: next })
    } catch (e) {
      setQueryData<SetupEmailsData | undefined>(SETUP_EMAILS, { ...data, on: !next })
      setProblem(e instanceof Error ? e.message : t('admin.onboarding.setupEmailsFailed'))
    }
  }
  return (
    <Card
      title={t('admin.onboarding.setupEmails')}
      help={t('admin.onboarding.setupEmailsHelp', { partner: data?.partnerDirectoryUrl ? 'yes' : 'no' })}
    >
      <SettingRow
        title={t('admin.onboarding.sendSetupEmails')}
        description={note && <NotConnected on={on} />}
        control={
          <Loading
            what={t('admin.onboarding.setupEmails')}
            loading={!data}
            error={query.error}
            onRetry={() => void query.reload()}
            skeleton={<Skeleton width={34} height={20} className="sk-round" />}
          >
            <Switch
              on={on}
              onChange={v => void change(v)}
              label={t('admin.onboarding.sendSetupEmails')}
              disabled={!data || (!on && !data.emailConnected)}
            />
          </Loading>
        }
      />
      {problem && (
        <p className="k-field-msg" role="alert">
          {problem}
        </p>
      )}
    </Card>
  )
}

export const FOUNDER_EMAIL = 'admin.founderEmail'
export const loadFounderEmail = async () => (await runAdmin('founderEmail.get', {})) as FounderEmailData
const looksLikeAddress = (v: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v)

/**
 * The personal email from a founder (apps/api/src/founder-email.ts): the name and address it comes from, and the
 * switch. Turning it on saves what is typed; while on, a change of the sender saves with the Save bar.
 */
export function FounderEmail() {
  const t = useT()
  const query = useQuery(FOUNDER_EMAIL, loadFounderEmail)
  const data = query.data
  const [name, setName] = useState<string | null>(null)
  const [address, setAddress] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const on = !!data?.sender
  const typed = {
    name: (name ?? data?.sender?.name ?? '').trim(),
    email: (address ?? data?.sender?.email ?? '').trim(),
  }
  const valid = typed.name.length > 0 && looksLikeAddress(typed.email)
  const changed = on && (typed.name !== data?.sender?.name || typed.email !== data?.sender?.email)
  async function save(sender: FounderEmailData['sender']) {
    if (!data) return
    setProblem(null)
    setBusy(true)
    setQueryData<FounderEmailData | undefined>(FOUNDER_EMAIL, { ...data, sender })
    try {
      setQueryData(FOUNDER_EMAIL, (await runAdmin('founderEmail.set', { sender })) as FounderEmailData)
      setName(null)
      setAddress(null)
    } catch (e) {
      setQueryData<FounderEmailData | undefined>(FOUNDER_EMAIL, data)
      setProblem(e instanceof Error ? e.message : t('admin.onboarding.founderEmailFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title={t('admin.onboarding.founderEmail')} help={t('admin.onboarding.founderEmailHelp')}>
      <Loading
        what={t('admin.onboarding.founderEmail')}
        loading={!data}
        error={query.error}
        onRetry={() => void query.reload()}
        skeleton={<Skeleton shape="text" width={240} />}
      >
        {data && (
          <>
            <form
              className="adm-founder-form"
              noValidate
              onSubmit={e => {
                e.preventDefault()
                if (changed && valid) void save(typed)
              }}
              onKeyDown={e => onSaveKey(e, changed && valid && !busy)}
            >
              <div className="k-fields-row">
                <Input
                  aria-label={t('admin.onboarding.founderName')}
                  placeholder={t('admin.onboarding.founderName')}
                  value={name ?? data.sender?.name ?? ''}
                  disabled={busy}
                  onChange={e => setName(e.target.value)}
                />
                <Input
                  aria-label={t('admin.onboarding.founderAddress')}
                  placeholder={t('admin.onboarding.founderAddress')}
                  type="email"
                  value={address ?? data.sender?.email ?? ''}
                  disabled={busy}
                  invalid={!!typed.email && !looksLikeAddress(typed.email)}
                  onChange={e => setAddress(e.target.value)}
                />
              </div>
              <p className="help">{t('admin.onboarding.founderAddressHelp')}</p>
              {/* While it is on, a changed sender saves with the Save bar; while off, the switch below saves it. */}
              <SaveBar
                dirty={changed}
                saving={busy}
                disabled={!valid}
                onCancel={() => {
                  setName(null)
                  setAddress(null)
                }}
              />
            </form>
            <SettingRow
              title={t('admin.onboarding.sendFounderEmail')}
              description={!data.emailConnected && <NotConnected on={on} />}
              control={
                <Switch
                  on={on}
                  onChange={v => void save(v ? typed : null)}
                  label={t('admin.onboarding.sendFounderEmail')}
                  disabled={busy || (!on && (!valid || !data.emailConnected))}
                />
              }
            />
          </>
        )}
      </Loading>
      {problem && (
        <p className="k-field-msg" role="alert">
          {problem}
        </p>
      )}
    </Card>
  )
}

/**
 * Setup milestones in the order a business reaches them (setup_events). The number and forwarding ones are the go-live
 * checklist's first steps ("Connect your number", "Turn on call forwarding"). number_connected comes with #488 (LIN-85).
 */
const milestoneLabels: Record<string, MessageKey> = {
  signup: msg('admin.onboarding.milestone.signup'),
  business_found: msg('admin.onboarding.milestone.businessFound'),
  assistant_heard: msg('admin.onboarding.milestone.assistantHeard'),
  mobile_added: msg('admin.onboarding.milestone.mobileAdded'),
  number_connected: msg('admin.onboarding.milestone.numberConnected'),
  forwarding_instructions_shown: msg('admin.onboarding.milestone.forwardingShown'),
  forwarding_verified: msg('admin.onboarding.milestone.forwardingVerified'),
  onboarding_skipped: msg('admin.onboarding.milestone.skipped'),
  onboarding_done: msg('admin.onboarding.milestone.done'),
}
const emailLabels: Record<string, MessageKey> = {
  setup_day0: msg('admin.onboarding.email.day0'),
  setup_day1: msg('admin.onboarding.email.day1'),
  setup_day3: msg('admin.onboarding.email.day3'),
  first_call: msg('admin.onboarding.email.firstCall'),
  week_summary: msg('admin.onboarding.email.week'),
  founder_hello: msg('admin.onboarding.email.founder'),
}

/** The milestones reached, oldest first. */
const reached = (w: AtRiskWorkspace, t: ReturnType<typeof useT>) =>
  Object.entries(w.milestones)
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([event, at]) => {
      const key = milestoneLabels[event]
      return { label: key ? t(key) : event, at }
    })

const DAYS = ['1', '3', '7', '14'] as const

type Translate = ReturnType<typeof useT>

/** The setup emails sent, oldest first. */
const emailsSent = (w: AtRiskWorkspace, t: Translate) =>
  Object.entries(w.emails)
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([kind, at]) => ({ label: emailLabels[kind] ? t(emailLabels[kind]) : kind, at }))

/** The same columns, row height and type as the All list: name with the owner under it, then the facts. */
const atRiskColumns = (t: Translate): Column<AtRiskWorkspace>[] => [
  {
    key: 'name',
    label: t('admin.onboarding.column.workspace'),
    sort: w => w.name,
    render: w => (
      <span className="adm-who">
        <span className="adm-strong">{w.name}</span>
        <span className="adm-sub">{w.owner_email ?? t('admin.onboarding.noOwner')}</span>
      </span>
    ),
  },
  {
    key: 'added',
    label: t('admin.onboarding.column.added'),
    firstDir: 'desc',
    sort: w => Date.parse(w.signed_up_at),
    render: w => day(w.signed_up_at),
  },
  {
    key: 'stopped',
    label: t('admin.onboarding.column.stoppedAfter'),
    render: w => {
      const steps = reached(w, t)
      const last = steps.at(-1)
      return (
        <span className="adm-who" title={steps.map(s => `${s.label} · ${when(s.at)}`).join('\n') || undefined}>
          <span>{last ? last.label : t('admin.onboarding.milestone.signup')}</span>
          {last && <span className="adm-sub">{when(last.at)}</span>}
        </span>
      )
    },
  },
  {
    key: 'emails',
    label: t('admin.onboarding.setupEmails'),
    wide: true,
    render: w => {
      const sent = emailsSent(w, t)
      return sent.length ? (
        <span title={sent.map(e => `${e.label} · ${when(e.at)}`).join('\n')}>
          {fmt().list(
            sent.map(e => e.label),
            { type: 'unit', style: 'short' },
          )}
        </span>
      ) : (
        <span className="adm-usage-empty">{t('admin.onboarding.noEmails')}</span>
      )
    },
  },
]

type AtRiskProps = {
  /** The views of Workspaces; the "added more than" chips sit on the right. */
  views: React.ReactNode
  onOpen: (id: string) => void
  keysRef: { current: ListKeys | null }
}

/** Workspaces › At risk: the All list's frame (search, sorting, J/K, a click opens the workspace). */
export function AtRisk({ views, onOpen, keysRef }: AtRiskProps) {
  const t = useT()
  const [days, setDays] = useState<(typeof DAYS)[number]>('1')
  const key = `admin.onboarding.${days}`
  const query = useQuery(key, () => loadAtRisk(Number(days)))
  const rows = query.data?.workspaces ?? null
  const columns = useMemo(() => atRiskColumns(t), [t])
  return (
    <>
      <div className="adm-risk-bar">
        {views}
        <FilterChips label={t('admin.onboarding.addedMoreThan')}>
          {DAYS.map(d => (
            <FilterChip
              key={d}
              pressed={days === d}
              title={t('admin.onboarding.moreThanDays', { days: Number(d) })}
              onClick={() => setDays(d)}
            >
              {t('admin.onboarding.overDays', { days: Number(d) })}
            </FilterChip>
          ))}
        </FilterChips>
      </div>
      {rows ? (
        <AdminList
          rows={rows}
          rowId={w => w.id}
          columns={columns}
          initialSort={{ key: 'added', dir: 'desc' }}
          className="adm-risk-list"
          searchText={w => `${w.name} ${w.owner_email ?? ''}`}
          searchLabel={t('admin.workspaces.search')}
          label={t('admin.onboarding.atRisk')}
          onOpen={w => onOpen(w.id)}
          keysRef={keysRef}
          empty={t('admin.onboarding.atRiskEmpty')}
        />
      ) : (
        <div className="k-card adm-listcard">
          <Loading
            what={t('admin.onboarding.listWhat')}
            loading
            error={query.error}
            onRetry={() => void query.reload()}
            skeleton={<SkeletonRows rows={6} columns={4} className="adm-sk-rows" />}
          />
        </div>
      )}
    </>
  )
}
