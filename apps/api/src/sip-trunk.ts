// A workspace's own phone system or SIP provider (Settings, Phone numbers, "Own phone system"): it sends the calls
// of a number straight to this server's SIP address and signs in with the workspace's user name and password
// (SIP digest). Each workspace has one LiveKit inbound trunk, "linedesk-sip-<workspace id>", that takes calls to
// exactly its own numbers with exactly its own credentials: LiveKit picks the trunk by the dialled number and then
// asks for that trunk's password, so no workspace's phone system reaches another workspace's assistant.
// The credentials are provider_settings rows of the workspace (provider `sip`), encrypted like its carrier
// credentials (workspace-carrier.ts); the password leaves the server once, in the answer that made it.
// The trunks are written with the other inbound numbers (inbound-trunk.ts); nothing here asks a carrier.
import type { SipTrunkData } from '@linedesk/actions'
import { CALL_MAX_MINUTES } from '@linedesk/actions'
import { provider_settings, type Tx } from '@linedesk/db'
import { sipTlsFromEnv, srtpRequiredFromEnv } from '@linedesk/telephony'
import { and, eq, inArray } from 'drizzle-orm'
import { createHash, randomBytes } from 'node:crypto'
import { Reject } from './handler-context.ts'
import { createRateLimiter } from './rate-limit.ts'
import { decryptSecret, encryptSecret, hasSecretsKey } from './secrets.ts'
import { carrierSlot } from './workspace-carrier.ts'

type Env = Record<string, string | undefined>

/** provider_settings.provider of these rows; the slot is the carrier credentials' (rotate-secrets-key.ts reads both). */
export const SIP_PROVIDER = 'sip'
export const SIP_TRUNK_PREFIX = 'linedesk-sip-'
export const sipTrunkName = (workspaceId: string) => `${SIP_TRUNK_PREFIX}${workspaceId}`

export type SipCredentials = { username: string; password: string }

/** A workspace connects at most this many numbers of its own phone system, and this many in an hour. */
export const SIP_NUMBERS_MAX = 10
export const SIP_CONNECTS_PER_HOUR = 10
export const allowSipConnect = createRateLimiter({ max: SIP_CONNECTS_PER_HOUR, windowMs: 60 * 60_000 })

const newId = () => `ps_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`
/** 190 bits, letters and digits only: every phone system's form takes it. */
const newPassword = () => randomBytes(24).toString('base64url').replaceAll(/[-_]/g, 'x')
const newUsername = () => `ld${randomBytes(8).toString('hex')}`

/** What the trunk's metadata says of the credentials it was written with, so a sync sees a password it has not got yet. */
export const credentialsMark = (c: SipCredentials) =>
  `linedesk:${createHash('sha256').update(`${c.username}:${c.password}`).digest('hex').slice(0, 24)}`

/** Whether this server can take calls from a phone system: a SIP address and a key to store the password with. */
export const sipTrunkAvailable = (env: Env = process.env) => !!env.LIVEKIT_SIP_ENDPOINT?.trim() && hasSecretsKey()

/** The stored credentials of these workspaces in clear; a workspace whose rows cannot be read is left out. */
export async function sipCredentialsOf(tx: Tx, workspaceIds: string[]): Promise<Map<string, SipCredentials>> {
  const found = new Map<string, SipCredentials>()
  if (!workspaceIds.length) return found
  const rows = await tx
    .select()
    .from(provider_settings)
    .where(and(inArray(provider_settings.workspace_id, workspaceIds), eq(provider_settings.provider, SIP_PROVIDER)))
  for (const workspaceId of workspaceIds) {
    try {
      const value = (field: string) => {
        const row = rows.find(r => r.workspace_id === workspaceId && r.field === field)
        return row ? decryptSecret(row.value_encrypted, carrierSlot(workspaceId, SIP_PROVIDER, field)) : ''
      }
      const credentials = { username: value('username'), password: value('password') }
      if (credentials.username && credentials.password) found.set(workspaceId, credentials)
    } catch {
      // Another SECRETS_KEY: the trunk stays as it is until the owner makes a new password.
    }
  }
  return found
}

async function store(
  tx: Tx,
  workspaceId: string,
  field: 'username' | 'password',
  value: string,
  actorId: string,
  now: string,
) {
  const values = {
    value_encrypted: encryptSecret(value, carrierSlot(workspaceId, SIP_PROVIDER, field)),
    last4: null,
    updated_at: now,
    updated_by: actorId,
  }
  await tx
    .insert(provider_settings)
    .values({ id: newId(), workspace_id: workspaceId, provider: SIP_PROVIDER, field, ...values })
    .onConflictDoUpdate({
      target: [provider_settings.workspace_id, provider_settings.provider, provider_settings.field],
      set: values,
    })
}

const refuseUnavailable = () => {
  if (!sipTrunkAvailable()) throw Reject.t('server.api.sipTrunkUnavailable')
}

/** The workspace's credentials, made now if it has none (its first number). `created`: the password is new. */
export async function ensureSipCredentials(tx: Tx, workspaceId: string, actorId: string, now: string) {
  refuseUnavailable()
  const existing = (await sipCredentialsOf(tx, [workspaceId])).get(workspaceId)
  if (existing) return { credentials: existing, created: false }
  const credentials = { username: newUsername(), password: newPassword() }
  await store(tx, workspaceId, 'username', credentials.username, actorId, now)
  await store(tx, workspaceId, 'password', credentials.password, actorId, now)
  return { credentials, created: true }
}

/** A new password for the same user name (a new user name too when the stored one cannot be read). */
export async function replaceSipPassword(
  tx: Tx,
  workspaceId: string,
  actorId: string,
  now: string,
): Promise<SipCredentials> {
  refuseUnavailable()
  const existing = (await sipCredentialsOf(tx, [workspaceId])).get(workspaceId)
  const credentials = { username: existing?.username ?? newUsername(), password: newPassword() }
  if (!existing) await store(tx, workspaceId, 'username', credentials.username, actorId, now)
  await store(tx, workspaceId, 'password', credentials.password, actorId, now)
  return credentials
}

/** What the settings page shows: the address to send calls to and the user name. Never the password. */
export async function sipTrunkStatus(tx: Tx, workspaceId: string, env: Env = process.env): Promise<SipTrunkData> {
  const secure = sipTlsFromEnv(env)
  const host = env.LIVEKIT_SIP_ENDPOINT?.trim() || null
  const username = hasSecretsKey()
    ? ((await sipCredentialsOf(tx, [workspaceId])).get(workspaceId)?.username ?? null)
    : null
  return {
    available: sipTrunkAvailable(env),
    host,
    port: secure ? 5061 : 5060,
    transport: secure ? 'tls' : 'tcp',
    username,
  }
}

/** The trunk LiveKit gets for a workspace: its numbers, its credentials, and the settings of the install's own trunk. */
export function sipTrunkBody(
  workspaceId: string,
  numbers: string[],
  credentials: SipCredentials,
  env: Env = process.env,
) {
  const encryption = srtpRequiredFromEnv(env)
    ? 'SIP_MEDIA_ENCRYPT_REQUIRE'
    : sipTlsFromEnv(env)
      ? 'SIP_MEDIA_ENCRYPT_ALLOW'
      : 'SIP_MEDIA_ENCRYPT_DISABLE'
  return {
    name: sipTrunkName(workspaceId),
    metadata: credentialsMark(credentials),
    numbers,
    authUsername: credentials.username,
    authPassword: credentials.password,
    // Only the INVITE's X- headers reach the call room, not every header as on the install's trunk: the phone
    // system's sign-in (Proxy-Authorization: user name, nonce, digest) would be among them. A phone system's
    // caller ID carries no carrier attestation anyway, so its callers count as not verified.
    includeHeaders: 'SIP_X_HEADERS',
    // As the install's trunk (apps/agent/src/sip-trunks.ts): calls end after CALL_MAX_MINUTES.
    maxCallDuration: `${CALL_MAX_MINUTES * 60}s`,
    media: { encryption },
  }
}
