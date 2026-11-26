// The contact's record beside the list (full width below 1100 px): the contact panel the call view shows too
// (ContactPanel.tsx), with the record's own actions (back, merge, block, delete) and the key facts of all their calls.
import type { Call } from '@linedesk/db/types'
import { useT } from '@linedesk/i18n/react'
import { callsFactSuggestions } from '../call/factSuggestions.ts'
import type { Step } from '../inbox/changes.ts'
import { monthDay, parseTs } from '../time.ts'
import { Badge } from '../ui/kit.tsx'
import { ContactPanel, type PanelSuggestions } from './ContactPanel.tsx'
import { contactLabel, type ContactRow } from './model.ts'

type Props = {
  row: ContactRow
  toast: (text: string) => void
  onOpenCall: (call: Call) => void
  onClose: () => void
  onDelete: (contactId: string) => void
  onMerge: () => void
  runUndoable: RunUndoable
}

type RunUndoable = (steps: Step[], inverse: Step[], label: string, key: string) => void

export function ContactDetail({ row, toast, onOpenCall, onClose, onDelete, onMerge, runUndoable }: Props) {
  const t = useT()
  const { contact, calls } = row
  const suggested: PanelSuggestions = {}
  for (const [field, s] of Object.entries(callsFactSuggestions(calls, contact)))
    suggested[field as keyof PanelSuggestions] = { value: s.value, date: monthDay(parseTs(s.call.started_at)) }
  const id = { contactId: contact.id }
  const toggleBlock = () =>
    contact.blocked_at
      ? runUndoable([['contact.unblock', id]], [['contact.block', id]], t('inbox.change.unblocked'), '')
      : runUndoable([['contact.block', id]], [['contact.unblock', id]], t('inbox.change.blocked'), '')
  return (
    <aside className="cv-side cust-side ct-detail" aria-label={t('call.contact.label')} data-esc-closes>
      <div className="ct-detail-in">
        <ContactPanel
          contact={contact}
          number={contact.phone}
          badges={contact.blocked_at && <Badge>{t('call.contact.blocked')}</Badge>}
          menu={[
            { label: t('contacts.detail.mergeWith'), icon: 'users', onSelect: onMerge },
            {
              label: contact.blocked_at ? t('call.contact.unblockNumber') : t('call.contact.blockNumber'),
              icon: 'ban',
              onSelect: toggleBlock,
            },
            {
              label: t('contacts.detail.delete'),
              icon: 'trash',
              kbd: '#',
              confirm: t('contacts.detail.deleteConfirm', { name: contactLabel(contact) }),
              onSelect: () => onDelete(contact.id),
            },
          ]}
          onBack={onClose}
          suggested={suggested}
          calls={calls}
          onOpenCall={onOpenCall}
          onChangeCall={change => runUndoable(change.steps, change.inverse, change.label, change.key)}
          toast={toast}
        />
      </div>
    </aside>
  )
}
