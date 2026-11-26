// Settings (#settings, G S): the one place every setting starts from. Three areas: the assistant (what callers hear)
// first, with its sections as tiles and a switcher when the workspace has more
// than one; Workspace settings (everyone in the workspace) and User settings (only you) below: a general icon, one
// sentence on what is in there and whom it is for, and the sections as short rows. Leaving or deleting the workspace
// is a quiet link under its rows, not a row like the others.
// Every tile and row opens that section directly (#assistant/<id>/<section>, #workspace/<section>, #account/<section>).
// Server admin stays its own entry in the navigation.
import type { Assistant, PhoneNumber } from '@linedesk/db/types'
import { useT } from '@linedesk/i18n/react'
import { type ReactNode, useState } from 'react'
import { notAnsweringWhy } from '../inbox/goLive.ts'
import { formatNumber } from '../onboarding/flow.ts'
import { usePresence } from '../shell/presence.ts'
import { pages } from '../shell/pages.tsx'
import { useAssistants, useRows } from '../store.tsx'
import type { IconName } from '../ui/icons.ts'
import { cx, Icon, Kbd } from '../ui/kit.tsx'
import { type PageSection, sectionHash } from '../ui/SettingsLayout.tsx'
import { StatusMark } from '../ui/StatusMark.tsx'
import { useAccountSections } from './account/index.tsx'
import { useAssistantSections } from './AssistantSettings.tsx'
import { useWorkspaceSections } from './WorkspaceSettings.tsx'
import './settings-home.css'

const ASSISTANT_ICONS: Record<string, IconName> = {
  general: 'mic',
  business: 'book',
  hours: 'clock',
  rules: 'flag',
  transfers: 'phone-out',
  emails: 'mail',
  booking: 'calendar',
  advanced: 'gear',
}
const WORKSPACE_ICONS: Record<string, IconName> = {
  general: 'globe',
  team: 'users',
  phone: 'phone',
  recordings: 'mic',
  export: 'disk',
  billing: 'chart',
  danger: 'trash',
}
const ACCOUNT_ICONS: Record<string, IconName> = {
  profile: 'user',
  preferences: 'gear',
  security: 'shield',
  sessions: 'globe',
  apiKeys: 'keyboard',
}

type Props = {
  canEdit: boolean
  billing: boolean
  workspaceName: string
  isInstanceAdmin: boolean
}

export function SettingsHome({ canEdit, billing, workspaceName, isInstanceAdmin }: Props) {
  return (
    <div className="page sh-page">
      <div className="sh-wrap">
        <AssistantArea canEdit={canEdit} isInstanceAdmin={isInstanceAdmin} />
        <div className="sh-pair">
          <WorkspaceArea canEdit={canEdit} billing={billing} workspaceName={workspaceName} />
          <AccountArea />
        </div>
      </div>
    </div>
  )
}

/** The numbers an assistant answers: the ones that name it, and those naming none for the first (default) one. */
const numbersOf = (assistant: Assistant, isDefault: boolean, numbers: PhoneNumber[]) =>
  numbers.filter(n => n.assistant_id === assistant.id || (!n.assistant_id && isDefault))

function AssistantArea({ canEdit, isInstanceAdmin }: { canEdit: boolean; isInstanceAdmin: boolean }) {
  const t = useT()
  const assistants = useAssistants()
  const numbers = useRows('phone_numbers').sort((a, b) => a.created_at.localeCompare(b.created_at))
  const [picked, setPicked] = useState<string | null>(null)
  const assistant = assistants.find(a => a.id === picked) ?? assistants[0]
  return (
    <section className="sh-card sh-assistant" aria-labelledby="sh-assistant-title">
      {assistants.length > 1 && (
        <div className="sh-switch" role="tablist" aria-label={t('settings.home.assistant.switch')}>
          {assistants.map((a, i) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={a.id === assistant?.id}
              className="sh-switch-item"
              onClick={() => setPicked(a.id)}
            >
              <span className="sh-mark sh-mark-sm" aria-hidden="true">
                <Icon name="waveform" size={14} />
              </span>
              <span className="sh-switch-text">
                <b>{a.name}</b>
                <span>
                  {numbersOf(a, i === 0, numbers).map(n => formatNumber(n.e164))[0] ??
                    t('settings.home.assistant.noNumber')}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {assistant ? (
        <AssistantBody
          key={assistant.id}
          assistant={assistant}
          numbers={numbersOf(assistant, assistant.id === assistants[0]?.id, numbers)}
          canEdit={canEdit}
          isInstanceAdmin={isInstanceAdmin}
        />
      ) : (
        <AreaHead
          id="sh-assistant-title"
          mark={
            <span className="sh-mark sh-mark-lg" aria-hidden="true">
              <Icon name="waveform" size={22} />
            </span>
          }
          title={pages.assistant.title}
          line={t('settings.home.assistant.lineNone')}
          href="#assistant"
          keys={['G', 'A']}
        />
      )}
    </section>
  )
}

function AssistantBody({
  assistant,
  numbers,
  canEdit,
  isInstanceAdmin,
}: {
  assistant: Assistant
  numbers: PhoneNumber[]
  canEdit: boolean
  isInstanceAdmin: boolean
}) {
  const t = useT()
  const sections = useAssistantSections(assistant, canEdit)
  const name = assistant.name.trim() || t('settings.assistant.name.fallback')
  return (
    <>
      <AreaHead
        id="sh-assistant-title"
        big
        mark={
          <span className="sh-mark sh-mark-lg" aria-hidden="true">
            <Icon name="waveform" size={22} />
          </span>
        }
        title={name}
        extra={<AnswerState assistant={name} numbers={numbers} isInstanceAdmin={isInstanceAdmin} />}
        line={t('settings.home.assistant.line', { name })}
        href={`#assistant/${assistant.id}/general`}
        keys={['G', 'A']}
      />
      <ul className="sh-tiles">
        {sections.map(s => (
          <li key={s.id}>
            <a className="sh-tile" href={`#assistant/${assistant.id}/${s.id}`}>
              <span className="sh-tile-head">
                <Icon name={ASSISTANT_ICONS[s.id] ?? 'gear'} size={15} />
                <b>{s.label}</b>
                {!!s.count && <span className="nav-n">{s.count}</span>}
                {s.mark}
              </span>
              {s.description && <span className="sh-tile-line">{s.description}</span>}
            </a>
          </li>
        ))}
      </ul>
    </>
  )
}

/** The assistant's numbers (each opens its settings) and whether calls to them are answered; nothing while unknown. */
function AnswerState({
  assistant,
  numbers,
  isInstanceAdmin,
}: {
  assistant: string
  numbers: PhoneNumber[]
  isInstanceAdmin: boolean
}) {
  const t = useT()
  const presence = usePresence()
  const why = notAnsweringWhy(presence, assistant, isInstanceAdmin)
  const state = !numbers.length ? (
    <StatusMark state="missing" label={t('settings.home.assistant.noNumber')} />
  ) : presence.kind === 'answering' ? (
    <StatusMark state="works" label={t('settings.home.assistant.answering')} />
  ) : why ? (
    <StatusMark state={why.reason === 'failing' ? 'failing' : 'partly'} label={why.title} />
  ) : null
  const words = !numbers.length
    ? t('settings.home.assistant.noNumber')
    : presence.kind === 'answering'
      ? t('settings.home.assistant.answering')
      : why?.title
  return (
    <span className="sh-state">
      {numbers.map(n => (
        <a
          key={n.id}
          className="as-chip"
          href={`#workspace/phone/${n.id}`}
          title={t('settings.assistantHeader.numberTip')}
        >
          {formatNumber(n.e164)}
        </a>
      ))}
      {state && (
        <span className="sh-state-words">
          {state}
          {words}
        </span>
      )}
    </span>
  )
}

function WorkspaceArea({
  canEdit,
  billing,
  workspaceName,
}: {
  canEdit: boolean
  billing: boolean
  workspaceName: string
}) {
  const t = useT()
  const all = useWorkspaceSections(canEdit, billing)
  const sections = all.filter(s => s.id !== 'danger')
  const danger = all.find(s => s.id === 'danger')
  return (
    <section className="sh-card" aria-labelledby="sh-workspace-title">
      <AreaHead
        id="sh-workspace-title"
        mark={<AreaMark icon="building" />}
        title={pages.workspace.title}
        line={t(billing ? 'settings.home.workspace.line' : 'settings.home.workspace.lineNoBilling', {
          workspace: workspaceName,
        })}
        href="#workspace"
      />
      <SectionRows page="workspace" sections={sections} icons={WORKSPACE_ICONS} />
      {danger && (
        <a className="sh-danger" href={sectionHash('workspace', danger.id)}>
          {danger.description}
        </a>
      )}
    </section>
  )
}

function AccountArea() {
  const t = useT()
  const sections = useAccountSections(true)
  return (
    <section className="sh-card" aria-labelledby="sh-account-title">
      <AreaHead
        id="sh-account-title"
        mark={<AreaMark icon="user" />}
        title={pages.account.title}
        line={t('settings.home.account.line')}
        href="#account"
      />
      <SectionRows page="account" sections={sections} icons={ACCOUNT_ICONS} />
    </section>
  )
}

/** Workspace and User settings: a general icon on a quiet square, the same for every workspace and person. */
function AreaMark({ icon }: { icon: IconName }) {
  return (
    <span className="sh-mark sh-mark-md" aria-hidden="true">
      <Icon name={icon} size={22} />
    </span>
  )
}

/** An area's head: its mark, its name (a link to the area) and one line on what is set there and for whom. */
function AreaHead({
  id,
  mark,
  title,
  extra,
  line,
  href,
  keys,
  big = false,
}: {
  id: string
  mark: ReactNode
  title: string
  extra?: ReactNode
  line: string
  href: string
  keys?: string[]
  big?: boolean
}) {
  return (
    <div className={cx('sh-head', big && 'is-big')}>
      {mark}
      <div className="sh-head-text">
        <span className="sh-title-row">
          <a id={id} className="sh-title" href={href}>
            {title}
          </a>
          {extra}
        </span>
        <span className="sh-line">{line}</span>
      </div>
      {keys && <Kbd keys={keys} className="sh-keys" />}
    </div>
  )
}

function SectionRows({
  page,
  sections,
  icons,
}: {
  page: string
  sections: readonly PageSection[]
  icons: Record<string, IconName>
}) {
  return (
    <ul className="sh-rows">
      {sections.map(s => (
        <li key={s.id}>
          <a className="sh-row" href={sectionHash(page, s.id)}>
            <Icon name={icons[s.id] ?? 'gear'} size={16} />
            <b>{s.label}</b>
            <Icon name="right" size={15} className="sh-row-go" />
          </a>
        </li>
      ))}
    </ul>
  )
}
