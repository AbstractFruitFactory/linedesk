import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type SyntheticEvent,
} from 'react'
import { clock } from '../time.ts'
import { RECORDINGS_NOT_KEPT } from '@linedesk/actions'
import { useWorkspaceSettings } from '../settings/settings-api.ts'
import { Icon } from '../ui/kit.tsx'
import {
  nextSpeed,
  RELOAD_AFTER_ERROR_MS,
  recordingLength,
  recordingMissing,
  registerPlayer,
  SEEK_STEP_SECONDS,
  seekSeconds,
} from './playback.ts'
import { useT } from '@linedesk/i18n/react'
import { fitLevels, recordingLevels } from './waveform.ts'

type Props = { callId: string; callDurationSec: number | null }

/**
 * Plays the call's recording: play or pause (Space), seek, speed, elapsed and total time. Nothing at all when the call
 * turns out to have no recording file (404); "could not be loaded" only for other failures. A load error first reloads
 * the recording where it was (an S3 store's link expires after a few minutes, and the next seek then fails).
 * Mount it with `key={callId}`, so no state of another call's recording is carried over.
 */
export function RecordingPlayer({ callId, callDurationSec }: Props) {
  const t = useT()
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [reportedLength, setReportedLength] = useState(Number.NaN)
  const [speed, setSpeed] = useState(1)
  const [dragging, setDragging] = useState(false)
  // Where to go on after a reload: the position and whether it was playing. The time of the last reload.
  const resume = useRef<{ at: number; play: boolean } | null>(null)
  const lastReload = useRef(0)
  // Why the audio failed, for the call it failed for: 'checking' until the API says whether there is a file at all.
  const [failure, setFailure] = useState<{ callId: string; kind: 'checking' | 'failed' | 'missing' } | null>(null)
  const failedAs = failure?.callId === callId ? failure.kind : null
  const failed = failedAs !== null
  const src = `/v1/calls/${callId}/recording`
  const length = recordingLength(reportedLength, callDurationSec)

  function toggle() {
    const el = audio.current
    if (!el || failed) return
    if (el.paused) void el.play().catch(() => setFailure({ callId, kind: 'failed' }))
    else el.pause()
  }
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  // No file: Space keeps its normal meaning, as on a call without a player.
  const missing = failedAs === 'missing'
  useEffect(() => (missing ? undefined : registerPlayer(() => toggleRef.current())), [missing])
  const waveform = useWaveform(src, missing || failed)

  const clamp = (seconds: number) => Math.max(0, Math.min(length, seconds))
  function seek(seconds: number) {
    const to = clamp(seconds)
    const el = audio.current
    // Before the metadata is in, the element ignores a new time: it is set once the file is ready.
    if (el && el.readyState >= HTMLMediaElement.HAVE_METADATA) el.currentTime = to
    else resume.current = { at: to, play: resume.current?.play ?? false }
    setPosition(to)
  }
  function changeSpeed() {
    const next = nextSpeed(speed)
    if (audio.current) audio.current.playbackRate = next
    setSpeed(next)
  }
  const pointerSeconds = (e: PointerEvent<HTMLDivElement>) => {
    const track = e.currentTarget.getBoundingClientRect()
    return seekSeconds(e.clientX, track.left, track.width, length)
  }
  // While dragging only the knob moves; the audio seeks once, where the pointer is let go.
  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    setPosition(clamp(pointerSeconds(e)))
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!dragging) return
    setDragging(false)
    seek(pointerSeconds(e))
  }
  function onTrackKey(e: KeyboardEvent) {
    const step = { ArrowRight: SEEK_STEP_SECONDS, ArrowLeft: -SEEK_STEP_SECONDS }[e.key]
    if (step) {
      e.preventDefault()
      e.stopPropagation()
      seek(position + step)
    } else if (e.key === 'Home') seek(0)
    else if (e.key === 'End') seek(length)
  }

  function onAudioError() {
    const el = audio.current
    if (el && Date.now() - lastReload.current > RELOAD_AFTER_ERROR_MS) {
      lastReload.current = Date.now()
      resume.current = { at: position, play: playing }
      el.load()
      return
    }
    setPlaying(false)
    setFailure({ callId, kind: 'checking' })
    void recordingMissing(src).then(none =>
      setFailure(now => (now?.callId === callId ? { callId, kind: none ? 'missing' : 'failed' } : now)),
    )
  }

  function onLoadedMetadata(e: SyntheticEvent<HTMLAudioElement>) {
    const el = e.currentTarget
    setFailure(null)
    setReportedLength(el.duration)
    const next = resume.current
    resume.current = null
    if (!next) return
    if (next.at > 0) el.currentTime = next.at
    if (next.play) void el.play().catch(() => setPlaying(false))
  }

  const shown = Math.min(position, length)
  const played = length ? Math.min(1, position / length) : 0
  if (missing) return null
  return (
    <section className="vn" aria-label={t('call.recording.label')}>
      {/* biome-ignore lint/a11y/useMediaCaption: the transcript below is the text of this recording */}
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onLoadedMetadata={onLoadedMetadata}
        onDurationChange={e => setReportedLength(e.currentTarget.duration)}
        onTimeUpdate={e => {
          if (!dragging && !e.currentTarget.seeking) setPosition(e.currentTarget.currentTime)
        }}
        onSeeked={e => {
          if (!dragging) setPosition(e.currentTarget.currentTime)
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          if (!resume.current) setPlaying(false)
        }}
        onEnded={() => setPlaying(false)}
        onError={onAudioError}
      />
      <button
        type="button"
        className="vn-btn"
        disabled={failed}
        aria-label={playing ? t('call.recording.pause') : t('call.recording.play')}
        title={t('common.withKey', {
          label: playing ? t('call.recording.pause') : t('call.recording.playShort'),
          key: 'Space',
        })}
        onClick={toggle}
      >
        <Icon name={playing ? 'pause' : 'play'} size={14} />
      </button>
      <div className="vn-body">
        {failedAs === 'failed' ? (
          <span className="help">{t('call.recording.loadFailed')}</span>
        ) : (
          <div
            className="vn-track"
            ref={waveform.measure}
            role="slider"
            tabIndex={0}
            aria-label={t('call.recording.position')}
            aria-valuemin={0}
            aria-valuemax={Math.round(length)}
            aria-valuenow={Math.round(shown)}
            aria-valuetext={t('call.recording.positionValue', { position: clock(shown), length: clock(length) })}
            onPointerDown={onPointerDown}
            onPointerMove={e => {
              if (dragging && e.buttons & 1) setPosition(clamp(pointerSeconds(e)))
            }}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDragging(false)}
            onLostPointerCapture={() => setDragging(false)}
            onKeyDown={onTrackKey}
          >
            {waveform.bars.length ? (
              <span className="vn-bars" aria-hidden="true">
                {waveform.bars.map((level, i) => (
                  <i
                    // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place in the track
                    key={i}
                    className={(i + 0.5) / waveform.bars.length <= played ? 'p' : undefined}
                    style={{ height: `${Math.max(8, Math.round(level * 100))}%` }}
                  />
                ))}
              </span>
            ) : (
              <span className="vn-line">
                <span className="vn-played" style={{ width: `${played * 100}%` }} />
              </span>
            )}
            <span className="vn-knob" style={{ left: `${played * 100}%` }} />
          </div>
        )}
      </div>
      <span className="vn-time">
        {clock(shown)} / {clock(length)}
      </span>
      <button
        type="button"
        className="vn-speed"
        aria-label={t('call.recording.speed', { speed })}
        onClick={changeSpeed}
      >
        {speed}×
      </button>
    </section>
  )
}

/** In place of the player when the workspace keeps no recordings (Settings, Recordings: Don't keep). */
export function RecordingNotKept() {
  const t = useT()
  const settings = useWorkspaceSettings().data
  if (!settings?.recordingOn || settings.recordingRetentionDays !== RECORDINGS_NOT_KEPT) return null
  return (
    <p className="cv-no-recording" title={t('call.recording.notKeptTitle')}>
      {t('call.recording.notKept')}
    </p>
  )
}

/** One bar and its gap, in pixels: thin bars, as in the reference UI. */
const BAR_PITCH = 4

/**
 * The waveform's bars for the track: the recording's levels (decoded once per call) fitted to the track's width,
 * none until they are in or when the recording has none to show (then the plain line stays).
 */
function useWaveform(src: string, off: boolean) {
  const [levels, setLevels] = useState<number[] | null>(null)
  const [width, setWidth] = useState(0)
  const observer = useRef<ResizeObserver | null>(null)
  useEffect(() => {
    if (off) return
    let current = true
    void recordingLevels(src).then(result => {
      if (current) setLevels(result)
    })
    return () => {
      current = false
    }
  }, [src, off])
  // The track's width decides how many bars fit.
  const measure = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!el) return
    setWidth(el.getBoundingClientRect().width)
    observer.current = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width))
    observer.current.observe(el)
  }, [])
  const bars = levels && width > 0 ? fitLevels(levels, Math.floor(width / BAR_PITCH)) : []
  return { bars, measure }
}
