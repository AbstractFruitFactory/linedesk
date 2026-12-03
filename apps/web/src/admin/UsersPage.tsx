// Users: a searchable list, filtered by chips, with Add user in the page header; a click opens the user with their workspaces and actions.
import { type MessageKey, msg } from '@linedesk/i18n'
import { useT } from '@linedesk/i18n/react'
import { useMemo, useState } from 'react'
import { fmt } from '../i18n/format.ts'
import { i18n } from '../i18n/index.tsx'
import { Card } from '../ui/form.tsx'
import { Avatar, Badge } from '../ui/kit.tsx'
import { AddUser } from './AddUser.tsx'
import { DetailActions, RowActions, useActionRunner, userActions } from './actions.tsx'
import { AdminList, type Column, type ListKeys } from './AdminList.tsx'
import { type AdminUser, type AdminWorkspace, filterUsers, signupSource, USER_FILTERS, type UserFilter } from './api.ts'
import { UserWorkspaces } from './Memberships.tsx'
import type { Notify } from './notify.ts'
import { day, when } from './parts.tsx'
import { ServerSet } from './ProviderDialog.tsx'
import { Fact } from './WorkspacesPage.tsx'
import { FilterChips, FilterChip } from '../ui/FilterChips.tsx'

const label = (u: AdminUser) => u.name || u.email

type Translate = ReturnType<typeof useT>

const userColumns = (t: Translate): Column<AdminUser>[] => [
  {
    key: 'name',
    label: t('admin.users.column.user'),
    sort: label,
    render: u => (
      <span className="adm-person">
        <Avatar name={label(u)} size={24} src={u.avatar_url} />
        <span className="adm-who">
          <span className="adm-strong">
            <span className="adm-name">{label(u)}</span>
            {u.instance_admin && <Badge>{t('admin.users.badge.serverAdmin')}</Badge>}
            {u.disabled_at && <Badge>{t('admin.users.badge.disabled')}</Badge>}
          </span>
          <span className="adm-sub">{u.email}</span>
        </span>
      </span>
    ),
  },
  {
    key: 'workspaces',
    label: t('admin.users.column.workspaces'),
    wide: true,
    render: u => <WorkspacesCell user={u} />,
  },
  {
    key: 'source',
    label: t('admin.users.column.source'),
    sort: u => signupSource(u),
    render: u => signupSource(u) ?? <span className="adm-muted">–</span>,
  },
  {
    key: 'signin',
    label: t('admin.users.column.lastSignIn'),
    firstDir: 'desc',
    sort: u => (u.last_sign_in_at ? Date.parse(u.last_sign_in_at) : null),
    render: u => when(u.last_sign_in_at),
  },
]

const names = (items: string[]) => fmt().list(items, { type: 'unit', style: 'short' })

/** Their workspaces; none yet: where they are invited, else "No workspace", both muted. */
export function workspacesText(u: Pick<AdminUser, 'workspaces' | 'invitations'>): { text: string; muted: boolean } {
  const { t } = i18n()
  if (u.workspaces.length) return { text: names(u.workspaces.map(w => w.name)), muted: false }
  if (u.invitations.length)
    return {
      text: t('admin.users.invitedTo', { workspaces: names(u.invitations.map(i => i.workspace_name)) }),
      muted: true,
    }
  return { text: t('admin.users.noWorkspace'), muted: true }
}

function WorkspacesCell({ user }: { user: AdminUser }) {
  const { text, muted } = workspacesText(user)
  return muted ? <span className="adm-muted">{text}</span> : <>{text}</>
}

type ListProps = {
  users: AdminUser[]
  workspaces: AdminWorkspace[]
  currentUserId: string
  onOpen: (id: string) => void
  keysRef: { current: ListKeys | null }
  notify: Notify
  reload: () => Promise<void>
  /** The page header's slot for its buttons (AdminMode): Add user goes there. */
  headActions: HTMLElement | null
}

const FILTER_LABELS: Record<UserFilter, MessageKey> = {
  all: msg('admin.users.filter.all'),
  admins: msg('admin.users.filter.serverAdmins'),
  noWorkspace: msg('admin.users.filter.noWorkspace'),
}

/** The Users filter as chips above the list, like the views of Workspaces: All, Server admins, No workspace. */
export function UserFilters({ filter, onPick }: { filter: UserFilter; onPick: (filter: UserFilter) => void }) {
  const t = useT()
  return (
    <FilterChips label={t('admin.users.filter.label')}>
      {USER_FILTERS.map(value => (
        <FilterChip key={value} pressed={filter === value} onClick={() => onPick(value)}>
          {t(FILTER_LABELS[value])}
        </FilterChip>
      ))}
    </FilterChips>
  )
}

export function UsersList({
  users,
  workspaces,
  currentUserId,
  onOpen,
  keysRef,
  notify,
  reload,
  headActions,
}: ListProps) {
  const runner = useActionRunner(notify)
  const t = useT()
  const [filter, setFilter] = useState<UserFilter>('all')
  const shown = useMemo(() => filterUsers(users, filter), [users, filter])
  const columns = useMemo(() => userColumns(t), [t])
  return (
    <>
      <AddUser workspaces={workspaces} users={users} toast={notify} reload={reload} headActions={headActions} />
      <UserFilters filter={filter} onPick={setFilter} />
      <AdminList
        rows={shown}
        rowId={u => u.id}
        columns={columns}
        initialSort={{ key: 'name', dir: 'asc' }}
        searchText={u =>
          `${u.name} ${u.email} ${u.workspaces.map(w => w.name).join(' ')} ${u.signup_utm_source ?? ''} ${u.signup_utm_medium ?? ''} ${u.signup_utm_campaign ?? ''} ${u.signup_referrer ?? ''}`
        }
        searchLabel={t('admin.users.search')}
        label={t('admin.sections.users.label')}
        onOpen={u => onOpen(u.id)}
        keysRef={keysRef}
        empty={filter === 'noWorkspace' ? t('admin.users.noWorkspaceEmpty') : t('admin.users.empty')}
        rowActions={u => <RowActions actions={userActions(u, currentUserId, reload)} onPick={runner.pick} />}
      />
      {runner.dialog}
    </>
  )
}

type DetailProps = {
  user: AdminUser
  workspaces: AdminWorkspace[]
  currentUserId: string
  notify: Notify
  reload: () => Promise<void>
  /** The page header's slot for its actions (AdminMode). */
  headActions: HTMLElement | null
}

export function UserDetail({ user: u, workspaces, currentUserId, notify, reload, headActions }: DetailProps) {
  const runner = useActionRunner(notify)
  const t = useT()
  const actions = userActions(u, currentUserId, reload)
  return (
    <>
      <DetailActions actions={actions} onPick={runner.pick} slot={headActions} />
      <Card title={t('admin.users.details')} className="adm-detail">
        <dl className="adm-facts">
          <Fact label={t('admin.users.fact.email')}>{u.email}</Fact>
          <Fact label={t('admin.users.fact.status')}>
            {u.disabled_at
              ? t('admin.users.fact.disabledAt', { when: when(u.disabled_at) })
              : t('admin.users.fact.active')}
          </Fact>
          <Fact label={t('admin.users.fact.serverAdmin')}>
            {u.instance_admin ? t('admin.users.fact.yes') : t('admin.users.fact.no')}
            {u.instance_admin_by_env && <ServerSet />}
          </Fact>
          <Fact label={t('admin.users.fact.lastSignIn')}>{when(u.last_sign_in_at)}</Fact>
          <Fact label={t('admin.users.fact.created')}>{day(u.created_at)}</Fact>
          <Fact label={t('admin.users.fact.source')}>{u.signup_utm_source ?? t('admin.users.fact.sourceNone')}</Fact>
          {u.signup_utm_medium && <Fact label={t('admin.users.fact.medium')}>{u.signup_utm_medium}</Fact>}
          {u.signup_utm_campaign && <Fact label={t('admin.users.fact.campaign')}>{u.signup_utm_campaign}</Fact>}
          {u.signup_referrer && <Fact label={t('admin.users.fact.referrer')}>{u.signup_referrer}</Fact>}
          <Fact label={t('admin.users.fact.terms')}>
            {u.terms
              ? t('admin.users.fact.termsAccepted', { version: u.terms.terms_version, when: when(u.terms.accepted_at) })
              : t('admin.users.fact.termsNone')}
          </Fact>
        </dl>
      </Card>
      <UserWorkspaces user={u} workspaces={workspaces} notify={notify} reload={reload} />
      {runner.dialog}
    </>
  )
}
