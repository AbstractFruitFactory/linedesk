import type { TranscriptSegment } from '@linedesk/db/types'
import type { ReactNode } from 'react'
import { highlight } from '../inbox/search.tsx'
import { clock } from '../time.ts'
import type { IconName } from '../ui/icons.ts'
import { cx, Icon } from '../ui/kit.tsx'
import { useT } from '@linedesk/i18n/react'

type Props = {
  segments: TranscriptSegment[]
  callerName: string
  assistantName: string
  search: string | null
  /** Where the call began and how it ended, as the first and last line. */
  start: { time: string; label: string }
  end: { time: string; label: string } | null
  /** Lines still being spoken on a live call, after the written ones (the test call shows them). */
  pending?: readonly { id: string; speaker: 'caller' | 'agent' | 'unknown'; text: string }[]
}

const toolIcons: Record<string, IconName> = { 'call.flagUrgent': 'spark', 'call.takeMessage': 'message' }

/** A line between the bubbles: the call's start or end, or something the assistant did. */
function EventLine({ icon, label, time }: { icon: IconName | null; label: string; time: string }) {
  return (
    <div className="k-event" role="note">
      <span className="k-event-in">{icon && <Icon name={icon} size={14} />}<span>{label}</span><time>{time}</time></span>
    </div>
  )
}

/** A system or tool line between the bubbles, e.g. "Flagged urgent". */
function CallEvent({ segment }: { segment: TranscriptSegment }) {
  const icon = segment.tool_event ? toolIcons[segment.tool_event.tool] ?? 'spark' : null
  return <EventLine icon={icon} label={segment.tool_event?.label ?? segment.text} time={clock(segment.at_ms / 1000)} />
}

type BubbleProps = {
  /** The caller's lines on the left, the assistant's on the right; a line whose speaker is not known yet in the middle. */
  side: 'caller' | 'agent' | 'unknown'
  author: string | null
  time: string | null
  pending?: boolean
  children: ReactNode
}

const sideClass = { caller: 'k-msg-them', agent: 'k-msg-me', unknown: 'k-msg-unknown' } as const

function Bubble({ side, author, time, pending, children }: BubbleProps) {
  const t = useT()
  return (
    <div className={cx('k-msg', sideClass[side], author && 'k-msg-tail', pending && 'k-msg-pending')}>
      <div className={cx('k-bubble', side === 'caller' ? 'k-tone-signal' : 'k-tone-neutral')}>
        {author && <div className="k-msg-author">{author}</div>}
        <span className="k-msg-text">{children}</span>
        <span className="k-meta-space" aria-hidden="true" />
        <span className="k-meta">{time ? <time>{time}</time> : <span className="k-typing" role="img" aria-label={t('call.transcript.speaking')}><i /><i /><i /></span>}</span>
      </div>
    </div>
  )
}

/** The conversation in spoken order. The speaker's name shows when the speaker changes. */
export function Transcript({ segments, callerName, assistantName, search, start, end, pending = [] }: Props) {
  const t = useT()
  const names: Record<string, string> = { caller: callerName, agent: assistantName, human: t('inbox.search.team') }
  let previous: string | null = null
  return (
    <div>
      <EventLine icon="phone-in" label={start.label} time={start.time} />
      {segments.map(s => {
        if (s.speaker === 'system') { previous = null; return <CallEvent key={s.id} segment={s} /> }
        const speakerChanged = previous !== s.speaker
        previous = s.speaker
        return (
          <Bubble key={s.id} side={s.speaker === 'caller' ? 'caller' : 'agent'} author={speakerChanged ? names[s.speaker]! : null} time={clock(s.at_ms / 1000)}>
            {highlight(s.text, search)}
          </Bubble>
        )
      })}
      {pending.map(line => {
        const speakerChanged = previous !== line.speaker
        previous = line.speaker === 'unknown' ? null : line.speaker
        const author = speakerChanged ? (names[line.speaker] ?? null) : null
        return (
          <Bubble key={line.id} side={line.speaker} author={author} time={null} pending>
            {line.text}
          </Bubble>
        )
      })}
      {end && <EventLine icon="phone-off" label={end.label} time={end.time} />}
    </div>
  )
}
