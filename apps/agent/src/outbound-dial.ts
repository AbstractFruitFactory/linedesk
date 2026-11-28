// Outbound AI calls (call.dial, LIN-873): the agent phones the person the API named, from the business's Linedesk
// number, through the same trunk a warm transfer from that number would use (the install's "linedesk-outbound", the
// workspace's own carrier account, or the business's own phone system). The call is registered before it rings
// (call.startOutbound), so a call nobody answers is filed too.
import type { ApiClient } from './api-client.ts'
import type { CallSession } from './call-session.ts'
import { type OnCallDialer, sipDialer } from './on-call-dialer.ts'
import { findOutboundTrunk, sipClient, TRANSFER_TRUNK_NAME } from './sip-trunks.ts'
import {
  ownTransferTrunk,
  phoneSystemTrunk,
  reprovisionTrunk,
  transferRoute,
  workspaceTrunkDialer,
} from './workspace-trunk.ts'

/** How long the phone rings before the call counts as not answered. */
export const OUTBOUND_RING_SECONDS = 40
/** The participant the person called joins as. */
export const OUTBOUND_IDENTITY = 'outbound-callee'

/** The dialer for the outbound call's person; null when this server has no trunk to dial out through. */
export async function outboundDialer(api: ApiClient, call: CallSession): Promise<OnCallDialer | null> {
  const from = call.businessNumber
  const to = call.outbound?.to
  if (!from || !to) return null
  const sip = sipClient()
  const route = await transferRoute(api, call, from)
  const { trunkName } = route
  if (route.carrier === 'sip' && trunkName)
    return workspaceTrunkDialer(
      () => phoneSystemTrunk(api, sip, call, trunkName, from),
      () => reprovisionTrunk(api, call, from),
      trunkId => sipDialer({ sip, trunkId, to, from }),
    )
  if (route.carrier !== 'default' && trunkName)
    return workspaceTrunkDialer(
      () => ownTransferTrunk(api, sip, call, trunkName, from),
      () => reprovisionTrunk(api, call),
      trunkId => sipDialer({ sip, trunkId, to, from }),
    )
  const trunkId = await findOutboundTrunk(sip, TRANSFER_TRUNK_NAME)
  return trunkId ? sipDialer({ sip, trunkId, to, from }) : null
}

/**
 * Rings the person and resolves once they answered; rejects when nobody answered, the line was busy or the carrier
 * refused the call. `maxCallSeconds`: the assistant's longest call.
 */
export async function dialOutbound(
  api: ApiClient,
  call: CallSession,
  room: string,
  maxCallSeconds: number | undefined,
  signal: AbortSignal,
): Promise<void> {
  const dialer = await outboundDialer(api, call)
  if (!dialer) throw new Error(`no outbound trunk: run setup-sip --outbound`)
  await dialer.dial({
    room,
    identity: OUTBOUND_IDENTITY,
    signal,
    ringSeconds: OUTBOUND_RING_SECONDS,
    ...(maxCallSeconds ? { maxCallSeconds } : {}),
  })
}
