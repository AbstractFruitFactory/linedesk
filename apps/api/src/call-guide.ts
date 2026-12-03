// Live call steering (call.guide, LIN-873): an owner's or admin's agent watching a running phone call over MCP
// (calls_get with since_ms) gives the assistant a new instruction. The API sends it to the voice agent in the call's
// room with LiveKit's server API (RoomService SendData, topic CALL_GUIDE_TOPIC), signed with the install's LiveKit
// secret; the agent takes only server packets with a valid signature (apps/agent/src/live-guide.ts), adds the
// instruction to its instructions and writes it into the transcript as a system line, so the team sees it.

import { createHmac, randomBytes } from 'node:crypto'
import { CALL_GUIDE_TOPIC, type CallGuidePacket, callGuideSigned } from '@linedesk/actions'
import { api_keys, calls, user } from '@linedesk/db'
import { and, eq, isNull } from 'drizzle-orm'
import type { Actor } from './context.ts'
import { db } from './db.ts'
import { type Handler, NotFound, type Preparer, Reject } from './handler-context.ts'
import { outboundCallsEnabled } from './outbound-call.ts'
import { livekitToken } from './livekit-status.ts'

type Env = Record<string, string | undefined>

/** Sends one packet to the agent in `room`; rejects when LiveKit did not take it. */
export type GuideSender = (room: string, packet: Omit<CallGuidePacket, 'sig'>) => Promise<void>

export function livekitGuideSender(env: Env = process.env, doFetch: typeof fetch = fetch): GuideSender | null {
  const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = env
  if (!url || !key || !secret) return null
  const base = `${url.replace(/^ws/, 'http').replace(/\/$/, '')}/twirp`
  return async (room, packet) => {
    const sig = createHmac('sha256', secret).update(callGuideSigned(room, packet)).digest('base64url')
    const data = Buffer.from(JSON.stringify({ ...packet, sig } satisfies CallGuidePacket)).toString('base64')
    const token = livekitToken(key, secret, { video: { roomAdmin: true, room } })
    const res = await doFetch(`${base}/livekit.RoomService/SendData`, {
      method: 'POST',
      body: JSON.stringify({
        room,
        data,
        kind: 'RELIABLE',
        topic: CALL_GUIDE_TOPIC,
        nonce: randomBytes(16).toString('base64'),
      }),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    // i18n-ignore: a log line for the operator, never shown in the app
    if (!res.ok) throw new Error(`LiveKit SendData answered HTTP ${res.status}`)
  }
}

/** Who sent the instruction, as the transcript names them: the member, or the API key's name; null: unknown. */
async function senderName(actor: Actor): Promise<string | null> {
  if (actor.apiKeyId) {
    const [key] = await db.select({ name: api_keys.name }).from(api_keys).where(eq(api_keys.id, actor.apiKeyId))
    return key?.name.trim() || null
  }
  const [person] = await db.select({ name: user.name }).from(user).where(eq(user.id, actor.actorId))
  return person?.name.trim() || null
}

export type GuideResult = { callId: string; at: string }

type Deps = { env?: Env; send?: GuideSender | null }

export function callGuidePreparers(deps: () => Deps = () => ({})): Record<string, Preparer> {
  return {
    'call.guide': async ({ actor, now }, input: { callId: string; instruction: string }): Promise<GuideResult> => {
      const { env = process.env, send = livekitGuideSender(env) } = deps()
      const workspaceId = actor.workspaceId
      if (!workspaceId) throw new Reject('no workspace (send x-workspace-id)')
      if (!(await outboundCallsEnabled(db, workspaceId))) throw Reject.t('server.api.dial.notEnabled')
      const [call] = await db
        .select({ id: calls.id, source: calls.source, ended_at: calls.ended_at, room: calls.room })
        .from(calls)
        .where(and(eq(calls.id, input.callId), eq(calls.workspace_id, workspaceId), isNull(calls.deleted_at)))
      if (!call) throw NotFound.t('server.api.callNotFound')
      if (call.source !== 'phone') throw Reject.t('server.api.guide.notPhone')
      if (call.ended_at || !call.room) throw Reject.t('server.api.guide.ended')
      if (!send) throw Reject.t('server.api.guide.unavailable')
      try {
        await send(call.room, { instruction: input.instruction, at: now, by: await senderName(actor) })
      } catch (e) {
        console.warn(`call.guide ${call.id}: ${e instanceof Error ? e.message : String(e)}`)
        throw Reject.t('server.api.guide.notDelivered')
      }
      return { callId: call.id, at: now }
    },
  }
}

export const callGuideHandlers: Record<string, Handler> = {
  // Everything happened in the preparer (the send is a network call, kept out of the transaction).
  'call.guide': async ({ prepared }) => ({ rows: {}, data: prepared as GuideResult }),
}
