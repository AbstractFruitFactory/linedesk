// Settings (#settings, G S): the one place every setting starts from. One list of three entries: the assistant
// (what callers hear; one entry per assistant when the workspace has several), the workspace (everyone in it) and
// you (only you). Each entry is one line on what is in there and opens its first page; the sub-pages are in that
// area's own navigation (Assistant › General, Workspace settings › General, User settings › Profile).
// Server admin stays its own entry in the navigation.
import type { Assistant, PhoneNumber } from '@linedesk/db/types'
import { useT } from '@linedesk/i18n/react'
import type { ReactNode } from 'react'
import { auth } from '../auth.ts'
import { notAnsweringWhy } from '../inbox/goLive.ts'
import { formatNumber } from '../onboarding/flow.ts'
import { usePresence } from '../shell/presence.ts'
import { pages } from '../shell/pages.tsx'
import { WorkspaceMark, workspaceIconOf } from '../shell/WorkspaceMark.tsx'
import { useWorkspaces } from '../shell/WorkspaceSwitcher.tsx'
import { useAssistants, useRows } from '../store.tsx'
import { tabWorkspace } from '../tabWorkspace.ts'
import { memberAvatar, useMember } from '../team/members.ts'
import { Card } from '../ui/form.tsx'
import { Avatar, Icon } from '../ui/kit.tsx'
import { Loading, Skeleton, useLoadState } from '../ui/LoadStates.tsx'
import { sectionHash } from '../ui/SettingsLayout.tsx'
import { StatusMark } from '../ui/StatusMark.tsx'
import './settings-home.css'

/** The global keys that open the (first) assistant; shown in its entry's tooltip, never as chips (rule 4). */
const ASSISTANT_KEYS = ['G', 'A']

type Props = {
  billing: boolean
  workspaceName: string
  isInstanceAdmin: boolean
}

export function SettingsHome({ billing, workspaceName, isInstanceAdmin }: Props) {
  const t = useT()
  const assistants = useAssistants()
  const loadState = useLoadState('assistants')
  return (
    <div className="page">
      <div className="page-in sh-page">
        <Card className="sh-list">
          <Loading
            what={t('settings.assistant.load')}
            loading={!assistants.length && loadState !== 'ready'}
            skeleton={<EntrySkeleton />}
          >
            <AssistantEntries assistants={assistants} isInstanceAdmin={isInstanceAdmin} />
          </Loading>
          <WorkspaceEntry name={workspaceName} billing={billing} />
          <YouEntry />
        </Card>
      </div>
    </div>
  )
}

/** The numbers an assistant answers: the ones that name it, and those naming none for the first (default) one. */
const numbersOf = (assistant: Assistant, isDefault: boolean, numbers: PhoneNumber[]) =>
  numbers.filter(n => n.assistant_id === assistant.id || (!n.assistant_id && isDefault))

function AssistantEntries({ assistants, isInstanceAdmin }: { assistants: Assistant[]; isInstanceAdmin: boolean }) {
  const t = useT()
  const numbers = useRows('phone_numbers').sort((a, b) => a.created_at.localeCompare(b.created_at))
  if (!assistants.length)
    return (
      <Entry
        href="#assistant"
        mark={<AssistantMark />}
        title={pages.assistant.title}
        line={t('settings.home.assistant.lineNone')}
        tip={`${pages.assistant.title} (${ASSISTANT_KEYS.join(' ')})`}
      />
    )
  return assistants.map((a, i) => {
    const name = a.name.trim() || t('settings.assistant.name.fallback')
    const own = numbersOf(a, i === 0, numbers)
    return (
      <Entry
        key={a.id}
        href={`#assistant/${a.id}/general`}
        mark={<AssistantMark />}
        title={name}
        meta={own[0] ? formatNumber(own[0].e164) : undefined}
        line={t('settings.home.assistant.line', { name })}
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
        ? ([why.reason === 'failing' ? 'failing' : 'partly', why.title] as const)
        : [null, null]
  if (!state) return null
  return (
    <>
      <StatusMark state={state} label={words} />
      <span className="sh-entry-state">{words}</span>
    </>
  )
}

function WorkspaceEntry({ name, billing }: { name: string; billing: boolean }) {
  const t = useT()
  const iconUrl = workspaceIconOf(useWorkspaces(), tabWorkspace() ?? '')
  return (
    <Entry
      href={sectionHash('workspace', 'general')}
      mark={<WorkspaceMark name={name} iconUrl={iconUrl} size="lg" />}
      title={name}
      line={t(billing ? 'settings.home.workspace.line' : 'settings.home.workspace.lineNoBilling')}
    />
  )
}

function YouEntry() {
  const t = useT()
  const user = auth.useSession().data?.user
  const me = useMember(user?.id ?? null)
  const name = user?.name || user?.email || pages.account.title
  return (
    <Entry
      href={sectionHash('account', 'profile')}
      mark={<Avatar name={name} src={me ? memberAvatar(me) : null} size={40} />}
      title={name}
      line={t('settings.home.account.line')}
    />
  )
}

/** The assistant's mark: the waveform on the dark square, as in the navigation. */
function AssistantMark() {
  return (
    <span className="sh-mark" aria-hidden="true">
      <Icon name="waveform" size={20} />
    </span>
  )
}

/** One entry: mark, title (with a quiet detail), one line on what is in there, a status, the chevron. All of it opens. */
function Entry({
  href,
  mark,
  title,
  meta,
  line,
  status,
  tip,
}: {
  href: string
  mark: ReactNode
  title: string
  meta?: string
  line: string
  status?: ReactNode
  tip?: string
}) {
  return (
    <a className="sh-entry" href={href} title={tip}>
      <span className="sh-entry-lead">{mark}</span>
      <span className="sh-entry-text">
        <span className="sh-entry-title">
          <b>{title}</b>
          {meta && <span className="sh-entry-meta">{meta}</span>}
        </span>
        <span className="sh-entry-line">{line}</span>
      </span>
      {status && <span className="sh-entry-status">{status}</span>}
      <Icon name="right" size={16} className="sh-entry-go" />
    </a>
  )
}

/** The assistant's entry while it loads: the same row with its mark, title and line as grey shapes. */
function EntrySkeleton() {
  return (
    <div className="sh-entry" aria-hidden="true">
      <span className="sh-entry-lead">
        <Skeleton width={40} height={40} className="sh-mark-sk" />
      </span>
      <span className="sh-entry-text">
        <span className="sh-entry-title">
          <Skeleton shape="text" width={72} />
        </span>
        <span className="sh-entry-line">
          <Skeleton shape="text" width={260} />
        </span>
      </span>
    </div>
  )
}
