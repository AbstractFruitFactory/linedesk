// The summary card on top of Assistant › Transfers (LIN-392, LIN-443). The sentences come
// from summaryModel.ts; these read the page's state (workspace settings, the assistant's draft) and show them.
import { useT } from '@linedesk/i18n/react'
import type { ReactNode } from 'react'
import type { IconName } from '../ui/icons.ts'
import { Sentence, SummaryCard } from '../ui/SummaryCard.tsx'
import type { TransferDraft } from './assistantDraft.ts'
import { closureState } from './closedDaysModel.ts'
import { useClosedDays } from './Holidays.tsx'
import { type Summary, transfersSummary } from './summaryModel.ts'
import { useContactWho } from './transferOwner.ts'

type Tags = Record<string, (chunks: ReactNode[]) => ReactNode>

/** A Summary in a SummaryCard: its sentences in one paragraph, and what needs the owner after a red badge. */
export function SummaryView({ summary, icon, tags }: { summary: Summary; icon: IconName; tags?: Tags }) {
  const t = useT()
  const { sentences, needsYou } = summary
  return (
    <SummaryCard
      icon={icon}
      label={t('settings.summary.label')}
      needsYou={
        needsYou && { badge: t('settings.summary.needsYou'), text: <Sentence sentence={needsYou} tags={tags} /> }
      }
    >
      {sentences.map((sentence, i) => (
        <span key={sentence.k}>
          {i > 0 && ' '}
          <Sentence sentence={sentence} tags={tags} />
        </span>
      ))}
    </SummaryCard>
  )
}

/** Transfers: who calls are put through to, and what happens when nobody fits. From the draft: it changes as you type. */
export function TransfersSummary({
  name,
  transfers,
  hoursOn,
}: {
  name: string
  transfers: readonly TransferDraft[]
  hoursOn: boolean
}) {
  const { today, closure } = useClosedDays()
  const vacationOn = !!closure && closureState(closure, today) === 'on'
  const who = useContactWho()
  return <SummaryView summary={transfersSummary({ name, transfers, hoursOn, vacationOn, who })} icon="phone-out" />
}
