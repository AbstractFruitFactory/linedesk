// "If not reached, try again" for outbound AI calls (call.dial `retry`, LIN-873): the delays between the tries. A delay
// is a number and a unit: `10m` (minutes), `1h` (hours) or `1d` (days). Minutes and hours count from the end of the
// try that did not reach the person; `Nd` is N days later at the time of day the first call was dialled ("tomorrow at
// the same time"). Every try then moves out of the night (apps/api/src/outbound-retry.ts, quiet hours).
import { z } from 'zod'

/** No try rings from this hour on until RETRY_QUIET_UNTIL_HOUR, in the workspace's time zone: it moves to then. */
export const RETRY_QUIET_FROM_HOUR = 21
export const RETRY_QUIET_UNTIL_HOUR = 8

/** Most tries after the first call. */
export const RETRY_DELAYS_MAX = 5
/** Shortest delay: the person gets a moment before the phone rings again. */
export const RETRY_DELAY_MIN_MINUTES = 5
/** Longest delay: a week. */
export const RETRY_DELAY_MAX_MINUTES = 7 * 24 * 60

export type RetryDelayUnit = 'm' | 'h' | 'd'
export type RetryDelay = { amount: number; unit: RetryDelayUnit }

const MINUTES: Record<RetryDelayUnit, number> = { m: 1, h: 60, d: 24 * 60 }
const DELAY = /^([1-9][0-9]{0,4})([mhd])$/

/** A delay such as `10m`, `1h` or `1d`, or null when it is not one or out of range (5 minutes to 7 days). */
export function parseRetryDelay(text: string): RetryDelay | null {
  const match = DELAY.exec(text)
  if (!match) return null
  const delay = { amount: Number(match[1]), unit: match[2] as RetryDelayUnit }
  const minutes = retryDelayMinutes(delay)
  return minutes >= RETRY_DELAY_MIN_MINUTES && minutes <= RETRY_DELAY_MAX_MINUTES ? delay : null
}

/** How long a delay is, in minutes (a day as 24 hours). */
export const retryDelayMinutes = (delay: RetryDelay) => delay.amount * MINUTES[delay.unit]

export const retryDelays = z
  .array(
    z.string().refine(s => parseRetryDelay(s) !== null, {
      // i18n-ignore: API and MCP validation message for agents and developers, not shown in the app
      message: 'a delay is a number and m, h or d (10m, 1h, 1d), from 5 minutes to 7 days',
    }),
  )
  .max(RETRY_DELAYS_MAX)

/** The choices of New call's "If not reached, try again" (the web app), in order. */
export const RETRY_PRESETS = {
  none: [],
  once: ['10m'],
  three: ['10m', '1h', '1d'],
} as const satisfies Record<string, readonly string[]>
export type RetryPreset = keyof typeof RETRY_PRESETS

/**
 * The state of an outbound call's tries to come, as calls_get and calls_list show it: `next_at` the next try (null:
 * none waits), `remaining` the tries left after the call(s) made so far, `attempt` which try this call was (1: the
 * first call), `state` how the chain stands.
 */
export type OutboundRetryView = {
  attempt: number
  state: 'calling' | 'scheduled' | 'done' | 'cancelled' | 'refused' | 'declined'
  next_at: string | null
  remaining: number
  /** Why the next try was not started (a refused retry: outbound calls turned off, a limit, a number not allowed). */
  refusal?: string
}
