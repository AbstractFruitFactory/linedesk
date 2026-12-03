// What is being said right now on a test call, before it is a transcript row. The voice agent
// publishes LiveKit's transcription text streams (topic lk.transcription): the caller's speech as
// it is recognised (each update replaces the last) and the assistant's words as they are spoken
// (each chunk adds to the last). The finished turn arrives as a transcript row through sync; until
// then the panel shows the line from the stream.
import type { TranscriptSegment } from '@linedesk/db/types'

export const TRANSCRIPTION_TOPIC = 'lk.transcription'
export const FINAL_ATTRIBUTE = 'lk.transcription_final'
export const SEGMENT_ATTRIBUTE = 'lk.segment_id'
export const TRACK_ATTRIBUTE = 'lk.transcribed_track_id'

/** How long a finished line waits for its transcript row before it is dropped anyway. */
export const FINAL_LINE_TTL_MS = 6000

/** Who says a line; 'unknown' while a stream cannot be told apart (shown on neither side). */
export type LiveSpeaker = 'caller' | 'agent' | 'unknown'
export type LiveLine = {
  id: string
  speaker: LiveSpeaker
  text: string
  /** When the line was finished (ms since epoch); null while it is still being spoken. */
  finishedAt: number | null
  /** How many transcript rows the speaker had when the line began: only later rows can be its own. */
  rowsBefore: number
}
export type LiveLines = readonly LiveLine[]

export type Chunk = {
  id: string
  speaker: LiveSpeaker
  text: string
  /** The caller's recognised speech replaces the line; the assistant's words add to it (an unknown speaker's line
   * is replaced by the stream's text so far). */
  mode: 'replace' | 'append'
  final: boolean
  now: number
  /** The speaker's transcript rows so far. */
  rowsBefore: number
}

/** The lines after one chunk of a stream. */
export function applyChunk(lines: LiveLines, chunk: Chunk): LiveLines {
  const current = lines.find(l => l.id === chunk.id)
  const text = chunk.mode === 'append' && current ? current.text + chunk.text : chunk.text
  const next: LiveLine = {
    id: chunk.id,
    speaker: chunk.speaker,
    text,
    finishedAt: current?.finishedAt ?? (chunk.final ? chunk.now : null),
    rowsBefore: current?.rowsBefore ?? chunk.rowsBefore,
  }
  return current ? lines.map(l => (l.id === chunk.id ? next : l)) : [...lines, next]
}

/** Marks a stream's line finished (its stream closed). */
export function finishLine(lines: LiveLines, id: string, now: number): LiveLines {
  return lines.map(l => (l.id === id && l.finishedAt === null ? { ...l, finishedAt: now } : l))
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** The rows a line of this speaker can become: an unknown speaker's line may be either side's. */
const rowsFor = (rows: readonly TranscriptSegment[], speaker: LiveSpeaker) =>
  rows.filter(r => (speaker === 'unknown' ? r.speaker === 'caller' || r.speaker === 'agent' : r.speaker === speaker))

/** A row says the same as the line (an interrupted reply is spoken only in part, so either may be the start of the other). */
function sameTurn(row: TranscriptSegment, line: LiveLine): boolean {
  const a = words(row.text)
  const b = words(line.text)
  return !!a && !!b && (a.startsWith(b) || b.startsWith(a))
}

/**
 * Lines still to show after the transcript rows: those still being spoken, and finished ones whose
 * row has not synced in yet (for at most FINAL_LINE_TTL_MS). Empty text is never shown.
 */
export function pendingLines(lines: LiveLines, rows: readonly TranscriptSegment[], now: number): LiveLines {
  return lines.filter(line => {
    if (!words(line.text)) return false
    const later = rowsFor(rows, line.speaker).slice(line.rowsBefore)
    if (later.some(row => sameTurn(row, line))) return false
    return line.finishedAt === null || now - line.finishedAt < FINAL_LINE_TTL_MS
  })
}

/** The speaker's transcript rows so far, for a new line's rowsBefore. */
export const rowsOf = (rows: readonly TranscriptSegment[], speaker: LiveSpeaker) => rowsFor(rows, speaker).length

/** The parts of a LiveKit transcription stream and room that tell whose speech a stream is. */
export type StreamSender = { identity: string }
type RoomParticipants = {
  remoteParticipants: ReadonlyMap<string, { isAgent: boolean; trackPublications: ReadonlyMap<string, unknown> }>
}

/**
 * Whose speech a transcription stream of a call is, for someone listening in. The voice agent sends the caller's
 * speech in the caller's name (lk.transcribed_track_id: the caller's microphone) and its own in its own name; so a
 * stream sent as anyone but the agent is the caller's (SIP callers on inbound and outbound calls alike), and one
 * sent as the agent is the agent's, unless it is about a track the agent does not publish (older agents sent
 * everything in their own name). A sender not (yet) in the room: unknown, never a guess.
 */
export function speakerOf(
  attributes: Readonly<Record<string, string>> | undefined,
  from: StreamSender,
  room: RoomParticipants,
): LiveSpeaker {
  const sender = room.remoteParticipants.get(from.identity)
  if (!sender) return 'unknown'
  if (!sender.isAgent) return 'caller'
  const track = attributes?.[TRACK_ATTRIBUTE]
  return track && !sender.trackPublications.has(track) ? 'caller' : 'agent'
}

/** Drops lines that will never be shown again, so the list stays short on a long call. */
export function pruneLines(lines: LiveLines, rows: readonly TranscriptSegment[], now: number): LiveLines {
  const shown = new Set(pendingLines(lines, rows, now).map(l => l.id))
  return lines.filter(l => l.finishedAt === null || shown.has(l.id))
}
