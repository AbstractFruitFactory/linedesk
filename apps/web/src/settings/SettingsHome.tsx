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
import type { ForwardedCall } from '../onboarding/forwarding-check.ts'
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
import { type AssistantCallState, assistantCallState, dialLine } from './phoneNumberModel.ts'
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
  const calls = useRows('calls')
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
    return (
      <AssistantRow
        key={a.id}
        id={a.id}
        name={name}
        numbers={numbersOf(a, i === 0, numbers)}
        calls={calls}
        isInstanceAdmin={isInstanceAdmin}
        tip={i === 0 ? `${name} (${ASSISTANT_KEYS.join(' ')})` : undefined}
      />
    )
  })
}

/**
 * One assistant: the number customers dial and how (its first number), and its state: "Forwarding not checked" (a
 * link to that number on Phone numbers) while one of its forwarding numbers has no proof, else whether calls are
 * answered (LIN-852, mockup B).
 */
function AssistantRow({
  id,
  name,
  numbers,
  calls,
  isInstanceAdmin,
  tip,
}: {
  id: string
  name: string
  numbers: PhoneNumber[]
  calls: readonly ForwardedCall[]
  isInstanceAdmin: boolean
  tip?: string
}) {
  const t = useT()
  const presence = usePresence()
  const why = notAnsweringWhy(presence, name, isInstanceAdmin)
  const answering =
    presence.kind === 'answering'
      ? 'answering'
      : why
        ? why.reason === 'failing'
          ? 'failing'
          : 'notAnswering'
        : 'unknown'
  const state = assistantCallState(numbers, calls, answering)
  return (
    <Row
      href={`#assistant/${id}/general`}
      lead={<AssistantMark />}
      title={name}
      line={numbers[0] ? dialLine(numbers[0]) : undefined}
      status={<AnswerState state={state} />}
      statusHref={
        state.kind === 'unchecked'
          ? {
              href: `#assistant/${id}/phone/${state.numberId}`,
              tip: t('settings.home.assistant.forwardingUncheckedTip'),
            }
          : undefined
      }
      tip={tip}
    />
  )
}

/** Whether calls to the assistant reach it, as a quiet mark with its words; nothing while unknown. */
function AnswerState({ state }: { state: AssistantCallState }) {
  const t = useT()
  const [mark, words] =
    state.kind === 'noNumber'
      ? (['missing', t('settings.home.assistant.noNumber')] as const)
      : state.kind === 'unchecked'
        ? (['partly', t('settings.home.assistant.forwardingUnchecked')] as const)
        : state.kind === 'answering'
          ? (['works', t('settings.home.assistant.answering')] as const)
          : state.kind === 'cannotAnswer'
            ? state.failing
              ? (['failing', t('settings.home.assistant.cannotAnswer')] as const)
              : (['partly', t('settings.home.assistant.cannotAnswerYet')] as const)
            : [null, null]
  if (!mark) return null
  return (
    <>
      <StatusMark state={mark} label={words} />
      <span>{words}</span>
    </>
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
 * chevron. All of it is one link to the area's page; SettingRow has no link of its own, so the row wraps it. A state
 * that opens another place (`statusHref`) can't sit inside that link: then the row's link lies over the whole row and
 * the state's own link above it.
 */
function Row({
  href,
  lead,
  title,
  aside,
  line,
  status,
  statusHref,
  tip,
}: {
  href: string
  lead: ReactNode
  title: string
  aside?: string
  line?: string
  status?: ReactNode
  statusHref?: { href: string; tip: string }
  tip?: string
}) {
  const row = (state: ReactNode) => (
    <>
      <SettingRow
        lead={<span className="sh-lead">{lead}</span>}
        title={<span className="sh-title">{title}</span>}
        aside={aside}
        description={line}
        control={state}
      />
      <Icon name="right" size={16} className="sh-go" />
    </>
  )
  if (statusHref)
    return (
      <div className="sh-row sh-row-split">
        <a className="sh-cover" href={href} title={tip}>
          <span className="sr-only">{title}</span>
        </a>
        {row(
          <a className="sh-state sh-state-link" href={statusHref.href} title={statusHref.tip}>
            {status}
          </a>,
        )}
      </div>
    )
  return (
    <a className="sh-row" href={href} title={tip}>
      {row(status && <span className="sh-state">{status}</span>)}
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
