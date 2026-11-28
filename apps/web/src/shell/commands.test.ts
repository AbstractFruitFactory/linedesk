import { actions, avatarUrlOf } from '@linedesk/actions'
import type { Call, WorkspaceMember } from '@linedesk/db/types'
import { describe, expect, it, vi } from 'vitest'
import { type CommandContext, commandGroups } from './commands.ts'

function context(): CommandContext {
  const noop = () => {}
  return {
    target: undefined,
    targetName: '',
    markDone: noop,
    markNotDone: noop,
    openRemind: noop,
    clearReminder: noop,
    toggleUnread: noop,
    remove: noop,
    toggleSpam: noop,
    toggleBlock: noop,
    me: 'u_1',
    assign: null,
    isBlocked: () => false,
    selection: null,
    goInbox: noop,
    goPage: vi.fn(),
    isInstanceAdmin: false,
    undo: noop,
    openSearch: noop,
    openHelp: noop,
    openNav: noop,
    signOut: noop,
  }
}

const find = (c: CommandContext, label: string) => {
  const found = commandGroups(c)
    .flatMap(g => g.items)
    .find(i => i.label === label)
  if (!found) throw new Error(`No command "${label}"`)
  return found
}

describe('⌘K places (LIN-165)', () => {
  it('Settings (G S), Workspace settings and its Team section (G T)', () => {
    const c = context()
    const home = find(c, 'Go to Settings')
    expect(home.shortcut).toEqual(['G', 'S'])
    home.run()
    expect(c.goPage).toHaveBeenLastCalledWith('settings')
    const settings = find(c, 'Go to Workspace settings')
    expect(settings.shortcut).toBeUndefined()
    for (const word of ['settings', 'phone numbers', 'recordings', 'export', 'rename', 'team', 'leave'])
      expect(settings.keywords).toContain(word)
    settings.run()
    expect(c.goPage).toHaveBeenLastCalledWith('workspace')
    const team = find(c, 'Go to Team')
    expect(team.shortcut).toEqual(['G', 'T'])
    team.run()
    expect(c.goPage).toHaveBeenLastCalledWith('workspace', 'team')
  })

  it('Integrations (G O), with API keys and Zapier found by typing (LIN-340)', () => {
    const c = context()
    const integrations = find(c, 'Go to Integrations')
    expect(integrations.shortcut).toEqual(['G', 'O'])
    for (const word of ['zapier', 'api keys', 'mcp', 'webhooks']) expect(integrations.keywords).toContain(word)
    integrations.run()
    expect(c.goPage).toHaveBeenLastCalledWith('integrations')
    find(c, 'API keys').run()
    expect(c.goPage).toHaveBeenLastCalledWith('integrations', 'api-keys')
    find(c, 'Connect Zapier').run()
    expect(c.goPage).toHaveBeenLastCalledWith('integrations', 'zapier')
  })

  it('rename, time zone, appointment value, notifications and leave are found by typing, and open their section', () => {
    const c = { ...context(), appointmentsInUse: true }
    const places: [string, ...unknown[]][] = [
      ['Rename workspace', 'workspace', 'general/edit'],
      ['Time zone', 'workspace', 'general/edit'],
      ['Appointment value', 'workspace', 'general/edit'],
      ['Notifications', 'account', 'profile'],
      ['Leave workspace…', 'workspace', 'danger'],
    ]
    for (const [label, ...to] of places) {
      const command = find(c, label)
      expect(command.searchOnly).toBe(true)
      command.run()
      expect(c.goPage).toHaveBeenLastCalledWith(...to)
    }
    expect(find(c, 'Appointment value').keywords).toContain('job')
  })

  it('offers the appointment value only once a calendar is added or an appointment was booked', () => {
    const labels = (c: CommandContext) => commandGroups(c).flatMap(g => g.items.map(i => i.label))
    expect(labels({ ...context(), appointmentsInUse: false })).not.toContain('Appointment value')
    expect(labels({ ...context(), appointmentsInUse: true })).toContain('Appointment value')
  })

  it('offers "Leave workspace…" to everyone but the owner, who cannot leave (A16)', () => {
    const labels = (c: CommandContext) => commandGroups(c).flatMap(g => g.items.map(i => i.label))
    expect(labels({ ...context(), isOwner: false })).toContain('Leave workspace…')
    expect(labels({ ...context(), isOwner: true })).not.toContain('Leave workspace…')
  })

  it('Account is a place like the others, and the old names are gone', () => {
    const c = context()
    find(c, 'Go to User settings').run()
    expect(c.goPage).toHaveBeenLastCalledWith('account')
    const labels = commandGroups(c).flatMap(g => g.items.map(i => i.label))
    expect(labels).not.toContain('User settings')
  })
})

describe('⌘K teammates show their picture (LIN-198)', () => {
  const member = (user_id: string, name: string, avatar_version: string | null) =>
    ({ id: `m-${user_id}`, user_id, name, avatar_version }) as unknown as WorkspaceMember
  const assign = {
    members: [member('u_1', 'Mike Brennan', 'me1'), member('u_2', 'Sam Ortiz', 'v2'), member('u_3', 'Ana Ruiz', null)],
    open: vi.fn(),
    to: vi.fn(),
    showMember: vi.fn(),
  }

  it('"Assign to …" and "Go to …\'s calls": the picture, or the initials without one', () => {
    const c = { ...context(), assign, target: { id: 'c1', assignee_id: null } as unknown as Call, targetName: 'Caller' }
    expect(find(c, 'Assign to Sam Ortiz')).toMatchObject({ avatar: 'Sam Ortiz', avatarSrc: avatarUrlOf('u_2', 'v2') })
    expect(find(c, 'Assign to Ana Ruiz')).toMatchObject({ avatar: 'Ana Ruiz', avatarSrc: null })
    expect(find(c, "Go to Sam Ortiz's calls")).toMatchObject({ avatarSrc: avatarUrlOf('u_2', 'v2') })
    expect(find(c, "Go to Ana Ruiz's calls")).toMatchObject({ avatarSrc: null })
  })
})

describe('New workspace', () => {
  it('is offered only where the account may create a workspace, and opens the dialog', () => {
    const has = (c: CommandContext) => commandGroups(c).some(g => g.items.some(i => i.label === 'New workspace…'))
    expect(has(context())).toBe(false)
    const open = vi.fn()
    const c = { ...context(), newWorkspace: open }
    find(c, 'New workspace…').run()
    expect(open).toHaveBeenCalled()
  })
})

describe('Delete… (A7: delete permanently now)', () => {
  const target = { id: 'c1', status: 'completed', inbox_state: 'open', unread: false, outcome: null } as unknown as Call
  const labels = (c: CommandContext) =>
    commandGroups(c)
      .flatMap(g => g.items)
      .map(i => i.label)

  it('is offered to owners and admins (confirmDelete set), next to Delete call', () => {
    const confirmDelete = vi.fn()
    const c = { ...context(), target, confirmDelete }
    expect(labels(c)).toContain('Delete call')
    const choose = find(c, 'Delete…')
    expect(choose.hint).toBe('Restorable for 30 days, or permanently now.')
    choose.run()
    expect(confirmDelete).toHaveBeenCalledWith(target)
  })

  it('is not offered to members (no confirmDelete): they delete, restorable for 30 days', () => {
    const c = { ...context(), target }
    expect(labels(c)).toContain('Delete call')
    expect(labels(c)).not.toContain('Delete…')
  })
})

describe('⌘K and the action registry (LIN-878)', () => {
  /** Public actions on a call that ⌘K does not offer, each with where the app offers it instead. */
  const NOT_A_COMMAND: Record<string, string> = {
    'call.restore': 'Undo (Z) after Delete',
    'call.setActionItems': 'edited in the call view, next to the summary',
    'call.dial': 'the Outbound calls page',
    'call.guide': 'the live call on the Outbound calls page',
    'call.cancelRetry': 'Cancel next to the next try, on the Outbound calls page',
  }
  const call = (over: Partial<Call>) =>
    ({ id: 'c1', unread: false, inbox_state: 'open', outcome: 'answered', urgency: 'normal', ...over }) as Call
  /** The commands of a call in every state that changes which ones are offered. */
  function offered(): string[] {
    const states: Partial<Call>[] = [
      {},
      { unread: true },
      { inbox_state: 'done' },
      { outcome: 'spam' },
      { urgency: 'urgent' },
      { reminder_at: '2999-01-01 09:00:00+00', assignee_id: 'u_2' },
    ]
    const found = new Set<string>()
    for (const blocked of [false, true])
      for (const state of states) {
        const c: CommandContext = {
          ...context(),
          target: call(state),
          isBlocked: () => blocked,
          setUrgent: () => {},
          assign: { members: [], open: () => {}, to: () => {}, showMember: () => {} },
        }
        for (const item of commandGroups(c).flatMap(g => g.items)) if (item.action) found.add(item.action)
      }
    return [...found]
  }

  it('every command that names an action names one of the registry', () => {
    for (const name of offered()) expect(actions.has(name), name).toBe(true)
  })

  it('every public action on a call is a command, or is listed with the place that offers it', () => {
    const named = new Set(offered())
    for (const def of actions.values()) {
      if (!def.public || def.readOnly || !def.name.startsWith('call.')) continue
      if (def.name in NOT_A_COMMAND)
        expect(named.has(def.name), `${def.name} is a command now: take it off the list`).toBe(false)
      else expect(named.has(def.name), `${def.name}: no ⌘K command; add one or list it with its place`).toBe(true)
    }
    for (const name of Object.keys(NOT_A_COMMAND)) expect(actions.has(name), name).toBe(true)
    // Blocking belongs to the contact, and ⌘K offers it on the call.
    expect(named.has('contact.block') && named.has('contact.unblock')).toBe(true)
  })
})
