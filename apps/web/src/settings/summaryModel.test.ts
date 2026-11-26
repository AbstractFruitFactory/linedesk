import { expect, test } from 'vitest'
import { fmt } from '../i18n/format.ts'
import { i18n } from '../i18n/index.tsx'
import type { SummarySentence } from '../ui/SummaryCard.tsx'
import type { TransferDraft } from './assistantDraft.ts'
import { notificationsSummary, type Summary, transfersSummary } from './summaryModel.ts'

/** A sentence as plain text: lists joined as the card joins them, tags (bold, a link) as their words. */
function text(sentence: SummarySentence | null): string {
  if (!sentence) return ''
  const words = (chunks: string[]) => chunks.join('')
  const values: Record<string, unknown> = { b: words, link: words }
  for (const [name, value] of Object.entries(sentence.values ?? {}))
    values[name] = Array.isArray(value) ? fmt().list(value as string[]) : value
  // Dates do not break over two lines (no-break spaces); compared with plain ones here.
  return i18n()
    .t(sentence.k, values as never)
    .replace(/\u00a0/g, ' ')
}
const all = (s: Summary) => s.sentences.map(text).join(' ')

const contact = (name: string, more: Partial<TransferDraft> = {}): TransferDraft => ({
  id: name,
  name,
  number: '+15035550142',
  condition: 'The caller asks for a person',
  hours_only: false,
  ring_seconds: 20,
  if_no_answer: 'next',
  enabled: true,
  briefing: true,
  ...more,
})
const transfers = { name: 'Maya', transfers: [], hoursOn: true, vacationOn: false }

test('transfers: who, in order, and what happens otherwise', () => {
  const two = [contact('Mike Brennan'), contact('Office', { hours_only: true })]
  expect(all(transfersSummary({ ...transfers, transfers: two }))).toBe(
    'Maya puts callers through to Mike Brennan and Office, the first one whose condition fits. Office takes calls only during business hours. When none fits or nobody answers, Maya takes a message.',
  )
  // Without business hours, "only during business hours" does not apply.
  expect(all(transfersSummary({ ...transfers, transfers: two, hoursOn: false }))).not.toContain('business hours')
  expect(all(transfersSummary({ ...transfers, transfers: [contact('Office', { hours_only: true })] }))).toBe(
    'Maya puts callers through to Office when the condition fits. Outside business hours, nobody is put through. When none fits or nobody answers, Maya takes a message.',
  )
  expect(all(transfersSummary({ ...transfers, transfers: two, vacationOn: true }))).toContain(
    'Vacation mode is on: nobody is put through until it ends.',
  )
})

test('transfers: none, switched off, or without a number', () => {
  expect(all(transfersSummary(transfers))).toBe('Maya puts no calls through; it takes a message.')
  const off = transfersSummary({ ...transfers, transfers: [contact('Mike Brennan', { enabled: false })] })
  expect(all(off)).toBe('Maya puts no calls through; it takes a message.')
  expect(off.needsYou).toBeNull()
  const missing = transfersSummary({
    ...transfers,
    transfers: [contact('Mike Brennan'), contact('Office', { number: ' ' })],
  })
  // Not a "Needs you": calls are still answered, and the contact itself says what to do.
  expect(missing.needsYou).toBeNull()
  expect(all(missing)).toContain('Maya puts callers through to Mike Brennan when the condition fits.')
  expect(all(missing)).toMatch(/Office has no number, so Maya skips it\.$/)
  const onlyMissing = transfersSummary({ ...transfers, transfers: [contact('Office', { number: '' })] })
  expect(onlyMissing.needsYou).toBeNull()
  expect(all(onlyMissing)).toBe(
    'Maya puts no calls through; it takes a message. Office has no number, so Maya skips it.',
  )
})

test("transfers: only the owner's contact, still without a number, says what happens until it has one", () => {
  const owner = contact('Owner', { id: 'person', number: '' })
  const who = (you: boolean) => (c: TransferDraft) => (c.id === 'person' ? { name: 'Mike Brennan', you } : null)
  expect(all(transfersSummary({ ...transfers, transfers: [owner], who: who(true) }))).toBe(
    'Maya takes a message for now. Callers who ask for a person reach you once your mobile number is in.',
  )
  expect(all(transfersSummary({ ...transfers, transfers: [owner], who: who(false) }))).toBe(
    'Maya takes a message for now. Callers who ask for a person reach Mike Brennan once their number is in.',
  )
  // With a number, the owner's name in place of "Owner".
  expect(
    all(transfersSummary({ ...transfers, transfers: [{ ...owner, number: '+15035550142' }], who: who(true) })),
  ).toContain('Maya puts callers through to Mike Brennan when the condition fits.')
})

const notify = {
  email: true,
  assigned: false,
  setupEmails: false,
  device: null,
  otherDevices: 0,
  pushSummary: true,
  brand: 'Linedesk',
} as const

test('notifications: what you get and how', () => {
  expect(all(notificationsSummary(notify))).toBe('You get an email for every call.')
  expect(all(notificationsSummary({ ...notify, assigned: true, device: 'push' }))).toBe(
    'You get an email for every call, an email when a call is assigned to you, and push notifications on this device. Push notifications say what the call was about.',
  )
  expect(all(notificationsSummary({ ...notify, email: false, device: 'open', pushSummary: false }))).toBe(
    'You get notifications on this device while Linedesk is open.',
  )
  expect(all(notificationsSummary({ ...notify, otherDevices: 2, pushSummary: false }))).toBe(
    'You get an email for every call and push notifications on 2 other devices.',
  )
  expect(all(notificationsSummary({ ...notify, email: false }))).toBe('You get no notifications.')
})
