// One outbound call: its goal, Listen while it runs, the summary once it ended, the transcript as it grows and the
// instructions it got. While it runs, the field at the bottom sends the assistant a new instruction (call.guide);
// the log under the transcript shows each one, sending, sent or why it failed.
import type { Call, TranscriptSegment } from '@linedesk/db/types'
import { useT } from '@linedesk/i18n/react'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { LiveCard } from '../call/LiveCard.tsx'
import { SummaryCard } from '../call/SummaryCard.tsx'
import { Transcript } from '../call/Transcript.tsx'
import { formatPhone } from '../inbox-model.ts'
import { callHash } from '../shell/useRoute.ts'
import { useCallAssistantName, useRows } from '../store.tsx'
import { clock, parseTs, timeLabel, untilLabel } from '../time.ts'
import { AppLink } from '../ui/AppLink.tsx'
import { Card, Textarea } from '../ui/form.tsx'
import { Button, Icon, Note } from '../ui/kit.tsx'
import { confirmErrorText } from '../ui/DangerConfirmDialog.tsx'
import { useWriteAction } from '../settings/settings-api.ts'
import { CALL_GUIDE_MAX } from '@linedesk/actions'
import { goalOfChain, instructionLog, isLive, type SentInstruction } from './model.ts'
import { OutboundStatus, useCalleeName } from './OutboundStatus.tsx'
import { sendGuide } from './outbound-api.ts'

type Props = {
  call: Call
  segments: TranscriptSegment[]
  answered: boolean
  onBack: () => void
}

/** The instructions this call got, newest last. */
function InstructionLog({
  call,
  segments,
  sent,
}: {
  call: Call
  segments: TranscriptSegment[]
  sent: SentInstruction[]
}) {
  const t = useT()
  const lines = instructionLog(segments, sent)
  if (lines.length === 0) return null
  const started = parseTs(call.started_at).getTime()
  return (
    <section className="oc-log" aria-label={t('call.outbound.guide.log')}>
      <b className="oc-log-h">{t('call.outbound.guide.log')}</b>
      <ol>
        {lines.map(line => (
          <li key={line.id} className={line.kind === 'sent' ? `is-${line.state}` : undefined}>
            <Icon name="send" size={13} />
            <span className="oc-log-text">
              {line.text}
              {line.kind === 'sent' && line.state === 'failed' && (
                <span className="oc-log-error" role="alert">
                  {line.error}
                </span>
              )}
            </span>
            <span className="oc-log-meta">
              {line.kind === 'transcript'
                ? clock(line.atMs / 1000)
                : line.state === 'sending'
                  ? t('call.outbound.guide.sending')
                  : line.state === 'failed'
                    ? t('call.outbound.guide.failed')
                    : clock(Math.max(0, (line.at - started) / 1000))}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

/**
 * "If not reached, try again" (call.dial `retry`): the next try and Cancel (call.cancelRetry), or that the tries were
 * stopped or the next one could not start. Nothing for a call without tries after it.
 */
export function RetryLine({ call }: { call: Call }) {
  const t = useT()
  const write = useWriteAction()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!call.retry_state) return null
  const cancel = async () => {
    setBusy(true)
    setError(null)
    try {
      await write('call.cancelRetry', { callId: call.id })
    } catch (err) {
      setError(confirmErrorText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="oc-retry" role="status">
      <Icon name={call.retry_state === 'scheduled' ? 'clock' : 'info'} size={14} />
      {call.retry_state === 'scheduled' && call.retry_next_at ? (
        <>
          <span className="oc-retry-text">
            {t('call.outbound.retry.next', { when: untilLabel(parseTs(call.retry_next_at)) })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            busy={busy}
            title={t('call.outbound.retry.cancelHint')}
            onClick={() => void cancel()}
          >
            {t('call.outbound.retry.cancel')}
          </Button>
        </>
      ) : (
        <span className="oc-retry-text">
          {call.retry_state === 'cancelled'
            ? t('call.outbound.retry.cancelled')
            : call.retry_state === 'declined'
              ? t('call.outbound.retry.declined')
              : t('call.outbound.retry.refused')}
        </span>
      )}
      {error && (
        <Note tone="danger" role="alert">
          {error}
        </Note>
      )}
    </div>
  )
}

/** The instruction field: Enter sends, Shift+Enter is a new line. Sticks to the bottom of the call. */
function GuideField({ assistant, onSend }: { assistant: string; onSend: (text: string) => void }) {
  const t = useT()
  const [text, setText] = useState('')
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    const value = text.trim()
    if (!value) return
    onSend(value)
    setText('')
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    submit()
  }
  return (
    <form className="oc-guide" onSubmit={submit}>
      <div className="oc-guide-row">
        <Textarea
          id="oc-guide"
          rows={1}
          value={text}
          maxLength={CALL_GUIDE_MAX}
          placeholder={t('call.outbound.guide.placeholder', { assistant })}
          aria-label={t('call.outbound.guide.label', { assistant })}
          onChange={e => setText(e.target.value)}
          onKeyDown={onKey}
        />
        <Button
          type="submit"
          variant="primary"
          icon="send"
          disabled={!text.trim()}
          title={t('common.withKey', { label: t('call.outbound.guide.send'), key: '⏎' })}
        >
          <span className="oc-guide-send">{t('call.outbound.guide.send')}</span>
        </Button>
      </div>
      <p className="oc-guide-note">{t('call.outbound.guide.note', { assistant })}</p>
    </form>
  )
}

export function OutboundDetail({ call, segments, answered, onBack }: Props) {
  const t = useT()
  const assistant = useCallAssistantName(call.assistant_id)
  const who = useCalleeName(call)
  const goal = goalOfChain(call, useRows('calls'))
  const live = isLive(call)
  const [sent, setSent] = useState<SentInstruction[]>([])
  const turns = segments.filter(s => s.speaker !== 'system').length

  // The newest line stays in view while the call runs (unless the person scrolled up to read).
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when a line or an instruction comes in
  useEffect(() => {
    const el = scroller.current
    if (el && live && pinned.current) el.scrollTop = el.scrollHeight
  }, [segments.length, sent.length, live])

  const send = (text: string) => {
    const id = crypto.randomUUID()
    setSent(list => [...list, { id, callId: call.id, text, at: Date.now(), state: 'sending' }])
    void sendGuide(call.id, text).then(result =>
      setSent(list => list.map(i => (i.id === id ? { ...i, ...result } : i))),
    )
  }

  return (
    <section className="oc-detail" aria-label={call.title ?? who} data-esc-closes>
      <div className="oc-detail-bar">
        <Button
          size="sm"
          variant="ghost"
          icon="left"
          className="oc-back"
          title={t('common.action.closeWithKey', { key: 'esc' })}
          onClick={onBack}
        >
          {t('call.outbound.back')}
        </Button>
        <AppLink to={callHash(call.id)}>{t('call.outbound.openInInbox')}</AppLink>
      </div>
      <div
        className="oc-detail-scroll"
        ref={scroller}
        onScroll={e => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}
      >
        <header className="oc-detail-head">
          <div className="oc-detail-status">
            <OutboundStatus call={call} answered={answered} />
            <span>{timeLabel(parseTs(call.started_at))}</span>
            <span>{t('inbox.status.outboundBy', { assistant })}</span>
            {(call.retry_attempt ?? 1) > 1 && (
              <span>{t('call.outbound.retry.attempt', { n: call.retry_attempt })}</span>
            )}
          </div>
          <h2>{call.title ?? goal ?? who}</h2>
          <p className="oc-detail-who">
            {who !== formatPhone(call.to_number) && <span>{who} · </span>}
            <span className="oc-num">{formatPhone(call.to_number)}</span>
          </p>
          <RetryLine call={call} />
        </header>
        {goal && (
          <Card className="oc-goal" title={t('call.outbound.goal')}>
            <p>{goal}</p>
          </Card>
        )}
        {live && <LiveCard call={call} segments={segments} assistantName={assistant} />}
        {!live && (
          <Card className="cv-sum">
            <SummaryCard call={call} />
          </Card>
        )}
        {turns > 0 ? (
          <div className="oc-transcript">
            <Transcript
              segments={segments}
              callerName={who}
              assistantName={assistant}
              search={null}
              start={{
                time: clock(0),
                label: t('call.outbound.transcriptStart', { assistant, number: formatPhone(call.to_number) }),
              }}
              end={
                live
                  ? null
                  : {
                      time: clock(call.duration_sec ?? Math.max(0, ...segments.map(s => s.at_ms / 1000))),
                      label: t('call.transcript.ended'),
                    }
              }
            />
          </div>
        ) : (
          <p className="oc-quiet">{live ? t('call.outbound.ringing') : t('call.outbound.noConversation')}</p>
        )}
        <InstructionLog call={call} segments={segments} sent={sent} />
      </div>
      {live && <GuideField assistant={assistant} onSend={send} />}
    </section>
  )
}
