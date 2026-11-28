// Outbound AI calls (call.dial, LIN-873): an agent connected over MCP or the API asks the assistant to phone someone.
// The API checks the request and starts the voice agent in a new room through a LiveKit agent dispatch whose
// metadata says whom to call and why. The metadata is set here with the install's LiveKit key, so nobody else can
// write it. The agent registers the call (call.startOutbound) and dials out through the same trunk as warm transfers
// (apps/agent/src/outbound-dial.ts); from there on it is an ordinary call: transcript, summary, call-end webhook.
import { type Language, type OutboundDialMetadata, isE164, phoneCountry } from '@linedesk/actions'
import { assistants, phone_numbers, workspace_settings } from '@linedesk/db'
import { and, asc, eq } from 'drizzle-orm'
import { assistantForNumber } from './assistants.ts'
import { db } from './db.ts'
import { type Handler, type Preparer, Reject } from './handler-context.ts'
import { livekitToken } from './livekit-status.ts'
import { numberRoute, outboundRefusal } from './outbound-policy.ts'
import { cancelRetry, openRetryChain, outboundRoom } from './outbound-retry.ts'
import { createRateLimiter } from './rate-limit.ts'

type Env = Record<string, string | undefined>

/** Whether a server admin turned outbound calls on for the workspace (workspace_settings.outbound_calls_enabled). */
export async function outboundCallsEnabled(tx: Pick<typeof db, 'select'>, workspaceId: string): Promise<boolean> {
  return (await outboundSettings(tx, workspaceId)).enabled
}

/** Whether outbound calls are on for the workspace, and the countries it may call besides the calling number's. */
export async function outboundSettings(
  tx: Pick<typeof db, 'select'>,
  workspaceId: string,
): Promise<{ enabled: boolean; extraCountries: string[] }> {
  const [row] = await tx
    .select({ on: workspace_settings.outbound_calls_enabled, extra: workspace_settings.outbound_extra_countries })
    .from(workspace_settings)
    .where(eq(workspace_settings.workspace_id, workspaceId))
  return { enabled: row?.on === true, extraCountries: row?.extra ?? [] }
}

/**
 * Calls stay in the country of the number they come from (Tim, 2026-11-28): no international outbound calls, except to
 * the countries a server admin allowed for the workspace (`extraCountries`, workspace.setOutboundCalls).
 */
export function domesticRefusal(from: string, to: string, extraCountries: readonly string[] = []): Reject | null {
  const a = phoneCountry(from)
  const b = phoneCountry(to)
  return a && b && (a === b || extraCountries.includes(b)) ? null : Reject.t('server.api.dial.notDomestic')
}

/** The voice agent's name (apps/agent/src/env.ts); it only joins rooms it is dispatched to by name. */
const AGENT_NAME = 'linedesk'
/** Outbound calls one workspace may start: a few a minute, more over the day (each costs money and reaches a person). */
export const DIALS_PER_MINUTE = 5
export const DIALS_PER_DAY = 200
const perMinute = createRateLimiter({ max: DIALS_PER_MINUTE, windowMs: 60_000 })
const perDay = createRateLimiter({ max: DIALS_PER_DAY, windowMs: 24 * 3600_000 })

export type DialResult = { room: string; to: string; from: string; assistantId: string }

/** Starts the agent in `room` with `metadata` (LiveKit AgentDispatchService, which creates the room). */
export type Dispatcher = (room: string, metadata: OutboundDialMetadata) => Promise<void>

export function livekitDispatcher(env: Env = process.env, doFetch: typeof fetch = fetch): Dispatcher | null {
  const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = env
  if (!url || !key || !secret) return null
  const base = `${url.replace(/^ws/, 'http').replace(/\/$/, '')}/twirp`
  return async (room, metadata) => {
    const token = livekitToken(key, secret, { video: { roomAdmin: true, roomCreate: true, room } })
    const res = await doFetch(`${base}/livekit.AgentDispatchService/CreateDispatch`, {
      method: 'POST',
      body: JSON.stringify({ room, agent_name: AGENT_NAME, metadata: JSON.stringify(metadata) }),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    // i18n-ignore: a log and command-log line for the operator, never shown in the app
    if (!res.ok) throw new Error(`LiveKit CreateDispatch answered HTTP ${res.status}`)
  }
}

/** The assistant that calls and the number it calls from: its own number, else the workspace's first one. */
async function caller(workspaceId: string, assistantId: string | undefined) {
  const numbers = await db
    .select({ e164: phone_numbers.e164, assistant_id: phone_numbers.assistant_id })
    .from(phone_numbers)
    .where(eq(phone_numbers.workspace_id, workspaceId))
    .orderBy(asc(phone_numbers.created_at))
  if (assistantId) {
    const [own] = await db
      .select({ id: assistants.id })
      .from(assistants)
      .where(and(eq(assistants.id, assistantId), eq(assistants.workspace_id, workspaceId)))
    if (!own) throw Reject.t('server.api.assistantNotFound')
    const number = numbers.find(n => n.assistant_id === assistantId) ?? numbers[0]
    return number ? { assistantId, from: number.e164 } : null
  }
  const number = numbers[0]
  if (!number) return null
  const assistant = await assistantForNumber(db, workspaceId, number.assistant_id)
  return assistant ? { assistantId: assistant.id, from: number.e164 } : null
}

type Deps = { env?: Env; dispatch?: Dispatcher | null; now?: () => number }

/** call.dial's input (packages/actions calls.ts). */
export type DialInput = {
  to: string
  goal: string
  first_sentence: string
  language?: Language
  assistantId?: string
  retry?: string[]
}

/**
 * Checks an outbound call and starts the agent for it in `room`: outbound calls on for the workspace, a valid number
 * in the country of the calling number and allowed by the outbound countries, the dial limits. call.dial and each try
 * of its `retry` (outbound-retry.ts) go through here. A Reject says why the call may not go out.
 */
export async function startDial(
  workspaceId: string,
  input: DialInput,
  room: string = outboundRoom(),
  { env = process.env, dispatch = livekitDispatcher(env), now = Date.now }: Deps = {},
): Promise<DialResult> {
  const settings = await outboundSettings(db, workspaceId)
  if (!settings.enabled) throw Reject.t('server.api.dial.notEnabled')
  if (!dispatch) throw Reject.t('server.api.dial.unavailable')
  const to = input.to.replace(/[\s().-]/g, '')
  if (!isE164(to)) throw Reject.t('server.api.dial.invalidNumber')
  const from = await caller(workspaceId, input.assistantId)
  if (!from) throw Reject.t('server.api.dial.noNumber')
  if (to === from.from) throw Reject.t('server.api.dial.ownNumber')
  const foreign = domesticRefusal(from.from, to, settings.extraCountries)
  if (foreign) throw foreign
  const refusal = await outboundRefusal(db, workspaceId, to, 'call', {
    strict: true,
    env,
    route: await numberRoute(db, workspaceId, from.from),
  })
  if (refusal) throw new Reject(refusal)
  const at = now()
  if (perMinute.full(workspaceId, at) || perDay.full(workspaceId, at)) throw Reject.t('server.api.dial.tooMany')
  perMinute(workspaceId, at)
  perDay(workspaceId, at)
  await dispatch(room, {
    source: 'outbound',
    workspaceId,
    assistantId: from.assistantId,
    to,
    from: from.from,
    goal: input.goal,
    firstSentence: input.first_sentence,
    ...(input.language ? { language: input.language } : {}),
  })
  return { room, to, from: from.from, assistantId: from.assistantId }
}

export function outboundCallPreparers(deps: () => Deps = () => ({})): Record<string, Preparer> {
  return {
    'call.dial': async ({ actor }, input: DialInput): Promise<DialResult> => {
      const workspaceId = actor.workspaceId
      if (!workspaceId) throw new Reject('no workspace (send x-workspace-id)')
      return startDial(workspaceId, input, outboundRoom(), deps())
    },
  }
}

export const outboundCallHandlers: Record<string, Handler> = {
  // A server admin turns outbound calls on or off for one workspace (the setting row exists for every workspace).
  'workspace.setOutboundCalls': async (
    { tx },
    input: { workspaceId: string; enabled: boolean; extraCountries?: string[] },
  ) => {
    const [row] = await tx
      .update(workspace_settings)
      .set({
        outbound_calls_enabled: input.enabled,
        ...(input.extraCountries ? { outbound_extra_countries: [...new Set(input.extraCountries)] } : {}),
      })
      .where(eq(workspace_settings.workspace_id, input.workspaceId))
      .returning()
    if (!row) throw Reject.t('server.api.noSuchWorkspace')
    return {
      rows: {},
      data: { workspaceId: input.workspaceId, enabled: input.enabled, extraCountries: row.outbound_extra_countries },
    }
  },
  // The call went out in the preparer (the dispatch is a network call, kept out of the transaction). With `retry`, the
  // chain of tries opens here for the room it rings in (outbound-retry.ts).
  'call.dial': async ({ tx, actor, prepared }, input: DialInput) => {
    const dialled = prepared as DialResult
    if (actor.workspaceId) await openRetryChain(tx, actor.workspaceId, dialled, input)
    return { rows: {}, data: dialled }
  },
  'call.cancelRetry': async ({ tx, actor }, input: { callId: string }) => {
    if (!actor.workspaceId) throw new Reject('no workspace (send x-workspace-id)')
    return cancelRetry(tx, actor.workspaceId, input.callId)
  },
}
