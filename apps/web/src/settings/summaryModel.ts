// The summary cards of Transfers and Notifications without React (LIN-392, LIN-443): what the page's
// settings do, as sentences (a message key and its values) for SummaryCard, and what needs the owner. Each reads
// the same state as its page, so the card changes with every edit.
import { msg } from '@linedesk/i18n'
import { i18n } from '../i18n/index.tsx'
import type { SummarySentence } from '../ui/SummaryCard.tsx'
import type { TransferDraft } from './assistantDraft.ts'
import type { ContactWho } from './transferOwner.ts'

export type Summary = { sentences: SummarySentence[]; needsYou: SummarySentence | null }

// ---------------------------------------------------------------------------------------------------------------
// Transfers

type TransfersInput = {
  name: string
  transfers: readonly TransferDraft[]
  /** The workspace uses business hours: "only during business hours" applies. */
  hoursOn: boolean
  /** Vacation mode is on today: nobody is put through. */
  vacationOn: boolean
  /** The owner's contact: their name, and whether it is the signed-in member (useContactWho). */
  who?: (c: TransferDraft) => ContactWho | null
}

/** "Maya puts callers through to Mike Brennan and Office: the first one whose condition fits. …" */
export function transfersSummary({ name, transfers, hoursOn, vacationOn, who }: TransfersInput): Summary {
  const contactName = (c: TransferDraft) =>
    who?.(c)?.name ?? (c.name.trim() || i18n().t('settings.transfer.newContact'))
  const live = transfers.filter(c => c.enabled && c.number.trim())
  // Switched on without a number: the assistant skips it and takes a message. Said plainly at the end, never as
  // "Needs you": calls are still answered; the contact itself says what to do.
  const noNumber = transfers.filter(c => c.enabled && !c.number.trim()).map(contactName)
  const skipped: SummarySentence[] = noNumber.length
    ? [{ k: msg('settings.summary.transfers.noNumber'), values: { name, contacts: noNumber, count: noNumber.length } }]
    : []
  // Only the owner's contact, still without a number: what happens until it has one, said to them.
  const waiting = transfers.filter(c => c.enabled && !c.number.trim())
  const owner = !live.length && waiting.length === 1 ? who?.(waiting[0]!) : null
  if (owner)
    return {
      sentences: [
        owner.you
          ? { k: msg('settings.summary.transfers.waitingForYou'), values: { name } }
          : { k: msg('settings.summary.transfers.waitingFor'), values: { name, contact: owner.name } },
      ],
      needsYou: null,
    }
  if (!live.length)
    return { sentences: [{ k: msg('settings.summary.transfers.none'), values: { name } }, ...skipped], needsYou: null }
  const sentences: SummarySentence[] = [
    { k: msg('settings.summary.transfers.to'), values: { name, contacts: live.map(contactName), count: live.length } },
  ]
  const hoursOnly = hoursOn ? live.filter(c => c.hours_only).map(contactName) : []
  if (hoursOnly.length === live.length) sentences.push({ k: msg('settings.summary.transfers.allHoursOnly') })
  else if (hoursOnly.length)
    sentences.push({
      k: msg('settings.summary.transfers.hoursOnly'),
      values: { contacts: hoursOnly, count: hoursOnly.length },
    })
  sentences.push({ k: msg('settings.summary.transfers.otherwise'), values: { name } })
  if (vacationOn) sentences.push({ k: msg('settings.summary.transfers.vacation') })
  return { sentences: [...sentences, ...skipped], needsYou: null }
}

// ---------------------------------------------------------------------------------------------------------------
// Notifications

type NotificationsInput = {
  email: boolean
  /** An email when a call is assigned to you (only for members who can be assigned calls). */
  assigned: boolean
  setupEmails: boolean
  /** This device: push notifications (also when the app is closed), only while the app is open, or none. */
  device: 'push' | 'open' | null
  /** Other devices of yours that get push notifications in this workspace. */
  otherDevices: number
  /** Push notifications say what the call was about. */
  pushSummary: boolean
  brand: string
}

/** "You get an email for every call and push notifications on this device." */
export function notificationsSummary(input: NotificationsInput): Summary {
  const { t } = i18n()
  const items = [
    input.email && t('account.notify.card.email'),
    input.assigned && t('account.notify.card.assigned'),
    input.setupEmails && t('account.notify.card.setup'),
    input.device === 'push' && t('account.notify.card.devicePush'),
    input.device === 'open' && t('account.notify.card.deviceOpen', { brand: input.brand }),
    input.otherDevices > 0 && t('account.notify.card.otherDevices', { count: input.otherDevices }),
  ].filter((item): item is string => !!item)
  if (!items.length) return { sentences: [{ k: msg('account.notify.card.none') }], needsYou: null }
  const sentences: SummarySentence[] = [{ k: msg('account.notify.card.gets'), values: { items } }]
  if (input.pushSummary && (input.device === 'push' || input.otherDevices > 0))
    sentences.push({ k: msg('account.notify.card.withSummary') })
  return { sentences, needsYou: null }
}
