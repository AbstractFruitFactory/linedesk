// Settings (#settings, G S): the one place every setting starts from, in three groups. Assistants: one row per
// assistant of the workspace (its number, whether it answers calls) and New assistant for who may create one.
// Workspace: what everyone shares. You: only you. Each row opens that area's first page; the sub-pages are in the
// area's own navigation (Assistant › General, Workspace settings › General, User settings › Profile).
// Server admin stays its own entry in the navigation.
import type { Assistant, PhoneNumber } from '@linedesk/db/types'
import { useT } from '@linedesk/i18n/react'
import { type ReactNode, useEffect, useState } from 'react'
import { auth } from '../auth.ts'
import { notAnsweringWhy } from '../inbox/goLive.ts'
import { formatNumber } from '../onboarding/flow.ts'
import { usePresence } from '../shell/presence.ts'
import { pages } from '../shell/pages.tsx'
import { WorkspaceMark, workspaceIconOf } from '../shell/WorkspaceMark.tsx'
import { useWorkspaces } from '../shell/WorkspaceSwitcher.tsx'
import { useAssistants, useRows, useRun } from '../store.tsx'
import { tabWorkspace } from '../tabWorkspace.ts'
import { memberAvatar, useMember } from '../team/members.ts'
import { LineGroup } from '../ui/FeatureLine.tsx'
import { Card } from '../ui/form.tsx'
import { Avatar, Icon } from '../ui/kit.tsx'
import { Loading, Skeleton, useLoadState } from '../ui/LoadStates.tsx'
import { SettingRow, SettingRows } from '../ui/SettingRow.tsx'
import { sectionHash } from '../ui/SettingsLayout.tsx'
import { StatusMark } from '../ui/StatusMark.tsx'
import './settings-home.css'

/** The global keys that open the (first) assistant; shown in its row's tooltip, never as chips (rule 4). */
const ASSISTANT_KEYS = ['G', 'A']

type Props = {
  billing: boolean
  workspaceName: string
  isInstanceAdmin: boolean
  /** Owners and admins: New assistant (the same permission as the assistant switcher's New). */
  canEdit: boolean
  toast: (text: string) => void
}

export function SettingsHome({ billing, workspaceName, isInstanceAdmin, canEdit, toast }: Props) {
  const t = useT()
  const assistants = useAssistants()
  const loadState = useLoadState('assistants')
  return (
    <div className="page">
      <div className="page-in sh-page">
        <section className="sh-group" aria-labelledby="sh-assistants">
          <LineGroup as="h2">
            <span id="sh-assistants">{t('settings.home.group.assistants')}</span>
          </LineGroup>
          <Card className="sh-card">
            <SettingRows>
              <Loading
                what={t('settings.assistant.load')}
                loading={!assistants.length && loadState !== 'ready'}
                skeleton={<RowSkeleton />}
              >
                <AssistantRows assistants={assistants} isInstanceAdmin={isInstanceAdmin} />
              </Loading>
              {canEdit && <NewAssistantRow assistants={assistants} toast={toast} />}
            </SettingRows>
          </Card>
        </section>
        <section className="sh-group" aria-labelledby="sh-workspace">
          <LineGroup as="h2">
            <span id="sh-workspace">{t('settings.home.group.workspace')}</span>
          </LineGroup>
          <Card className="sh-card">
            <WorkspaceRow name={workspaceName} billing={billing} />
          </Card>
        </section>
        <section className="sh-group" aria-labelledby="sh-you">
          <LineGroup as="h2">
            <span id="sh-you">{t('settings.home.group.you')}</span>
          </LineGroup>
          <Card className="sh-card">
            <YouRow />
          </Card>
        </section>
      </div>
    </div>
  )
}

/** The numbers an assistant answers: the ones that name it, and those naming none for the first (default) one. */
const numbersOf = (assistant: Assistant, isDefault: boolean, numbers: PhoneNumber[]) =>
  numbers.filter(n => n.assistant_id === assistant.id || (!n.assistant_id && isDefault))

function AssistantRows({ assistants, isInstanceAdmin }: { assistants: Assistant[]; isInstanceAdmin: boolean }) {
  const t = useT()
  const numbers = useRows('phone_numbers').sort((a, b) => a.created_at.localeCompare(b.created_at))
  if (!assistants.length)
    return (
      <Row
        href="#assistant"
        lead={<AssistantMark />}
        title={pages.assistant.title}
        tip={`${pages.assistant.title} (${ASSISTANT_KEYS.join(' ')})`}
      />
    )
  return assistants.map((a, i) => {
    const name = a.name.trim() || t('settings.assistant.name.fallback')
    const own = numbersOf(a, i === 0, numbers)
    return (
      <Row
        key={a.id}
        href={`#assistant/${a.id}/general`}
        lead={<AssistantMark />}
        title={name}
        aside={own[0] ? formatNumber(own[0].e164) : undefined}
        status={<AnswerState assistant={name} hasNumber={own.length > 0} isInstanceAdmin={isInstanceAdmin} />}
        tip={i === 0 ? `${name} (${ASSISTANT_KEYS.join(' ')})` : undefined}
      />
    )
  })
}

/** Whether calls to the assistant are answered, as a quiet mark with its words; nothing while unknown. */
function AnswerState({
  assistant,
  hasNumber,
  isInstanceAdmin,
}: {
  assistant: string
  hasNumber: boolean
  isInstanceAdmin: boolean
}) {
  const t = useT()
  const presence = usePresence()
  const why = notAnsweringWhy(presence, assistant, isInstanceAdmin)
  const [state, words] = !hasNumber
    ? (['missing', t('settings.home.assistant.noNumber')] as const)
    : presence.kind === 'answering'
      ? (['works', t('settings.home.assistant.answering')] as const)
      : why
        ? why.reason === 'failing'
          ? (['failing', t('settings.home.assistant.cannotAnswer')] as const)
          : (['partly', t('settings.home.assistant.cannotAnswerYet')] as const)
        : [null, null]
  if (!state) return null
  return (
    <span className="sh-state">
      <StatusMark state={state} label={words} />
      <span>{words}</span>
    </span>
  )
}

/**
 * New assistant, as in the assistant switcher (AssistantHeader): creates one, and opens it as soon as it arrives by
 * sync.
 */
function NewAssistantRow({ assistants, toast }: { assistants: Assistant[]; toast: (text: string) => void }) {
  const t = useT()
  const run = useRun()
  const [awaiting, setAwaiting] = useState<Set<string> | null>(null)
  useEffect(() => {
    if (!awaiting) return
    const added = assistants.find(a => !awaiting.has(a.id))
    if (!added) return
    setAwaiting(null)
    window.location.hash = `#assistant/${added.id}/general`
    toast(t('settings.assistantHeader.added', { name: added.name }))
  }, [assistants, awaiting, toast, t])
  return (
    <button
      type="button"
      className="sh-row sh-add"
      disabled={!!awaiting}
      onClick={() => {
        setAwaiting(new Set(assistants.map(a => a.id)))
        void run('assistant.create', {})
      }}
    >
      <SettingRow
        lead={
          <span className="sh-lead">
            <Icon name="plus" size={16} />
          </span>
        }
        title={t('settings.assistantHeader.new')}
      />
    </button>
  )
}

function WorkspaceRow({ name, billing }: { name: string; billing: boolean }) {
  const t = useT()
  const iconUrl = workspaceIconOf(useWorkspaces(), tabWorkspace() ?? '')
  return (
    <Row
      href={sectionHash('workspace', 'general')}
      lead={<WorkspaceMark name={name} iconUrl={iconUrl} size="lg" />}
      title={name}
      line={t(billing ? 'settings.home.workspace.line' : 'settings.home.workspace.lineNoBilling')}
    />
  )
}

function YouRow() {
  const t = useT()
  const user = auth.useSession().data?.user
  const me = useMember(user?.id ?? null)
  const name = user?.name || user?.email || pages.account.title
  return (
    <Row
      href={sectionHash('account', 'profile')}
      lead={<Avatar name={name} src={me ? memberAvatar(me) : null} size={32} />}
      title={name}
      line={t('settings.home.account.line')}
    />
  )
}

/** The assistant's mark: the waveform on the dark square, as in the navigation. */
function AssistantMark() {
  return (
    <span className="sh-mark" aria-hidden="true">
      <Icon name="waveform" size={16} />
    </span>
  )
}

/**
 * One row: a SettingRow (mark, title with a quiet detail, at most one grey line, the state at the right end) and the
 * chevron. All of it is one link to the area's page; SettingRow has no link of its own, so the row wraps it.
 */
function Row({
  href,
  lead,
  title,
  aside,
  line,
  status,
  tip,
}: {
  href: string
  lead: ReactNode
  title: string
  aside?: string
  line?: string
  status?: ReactNode
  tip?: string
}) {
  return (
    <a className="sh-row" href={href} title={tip}>
      <SettingRow
        lead={<span className="sh-lead">{lead}</span>}
        title={<span className="sh-title">{title}</span>}
        aside={aside}
        description={line}
        control={status}
      />
      <Icon name="right" size={16} className="sh-go" />
    </a>
  )
}

/** An assistant's row while the assistants load: the same row with its mark, name and state as grey shapes. */
function RowSkeleton() {
  return (
    <div className="sh-row" aria-hidden="true">
      <div className="k-setrow has-lead">
        <span className="sh-lead">
          <Skeleton width={32} height={32} className="sh-mark-sk" />
        </span>
        <div className="k-setrow-text">
          <Skeleton shape="text" width={140} />
        </div>
        <div className="k-setrow-end">
          <Skeleton shape="text" width={110} />
        </div>
      </div>
      <span className="sh-go-sk" />
    </div>
  )
}
