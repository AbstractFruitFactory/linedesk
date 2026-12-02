// New-call notifications: an email per finished call (summary and a link) and a browser
// notification while the app is open. Each member sets their own; the workspace's defaults apply
// to members who never changed theirs. Stored in tables that are not synced, so no patch.
import { z } from 'zod'
import { defineAction } from './define.ts'

export type NotificationChannels = { email: boolean; browser: boolean }

/** Who last changed something of a member's, when it was not the member: "Last changed by <name> on <date>". */
export type ChangedBy = { name: string; at: string }

/**
 * Web Push for the caller: `publicKey` is the server's VAPID key (null: push is not set up on this
 * install), `devices` the ids (pushDeviceId) of the browsers that get pushes in this workspace,
 * `summary` whether a push says what the call was about.
 */
/**
 * `publicKey`: Web Push's key (null: no push for browsers). `native`: whether the Linedesk app can get pushes on iOS
 * (APNs) and Android (FCM) on this server (absent from an older server).
 */
export type PushSettings = {
  publicKey: string | null
  native?: { ios: boolean; android: boolean }
  devices: string[]
  summary: boolean
}

/** `data` of `notifications.get`: what applies to the caller, their own choices (null: the default), and the defaults. */
export type NotificationSettingsData = {
  effective: NotificationChannels
  own: { email: boolean | null; browser: boolean | null }
  defaults: NotificationChannels
  canEditDefaults: boolean
  push: PushSettings
  /** An email when a teammate assigns a call to you (on unless you turned it off). */
  assignedEmail: boolean
  /** Setup emails while the workspace gets set up (on unless you turned them off); null: you are no owner, or this install sends none. */
  setupEmails: boolean | null
  /** False while this server sends no email (none set up, or only to its log): the settings are kept, nothing arrives. Absent from an older server. */
  emailReady?: boolean
  /** The last change was made by an owner or admin (Workspace settings › Team), not by you; null when it was yours. Absent from an older server. */
  changedBy?: ChangedBy | null
}

/** Until a workspace sets its own defaults: email and browser notifications are on. */
export const DEFAULT_NOTIFICATIONS: NotificationChannels = { email: true, browser: true }

export const notificationsGet = defineAction({
  name: 'notifications.get',
  description:
    'Read your new-call notification settings in this workspace (email per call, browser notifications) and the workspace defaults.',
  input: z.object({}),
  permission: 'call:read',
  readOnly: true,
})

// Every member may change their own settings (call:read is what every member role has); the
// handler only ever writes the caller's own row.
export const notificationsUpdate = defineAction({
  name: 'notifications.update',
  description: 'Change your own new-call notifications in this workspace. null goes back to the workspace default.',
  input: z.object({
    email: z.boolean().nullable().optional(),
    browser: z.boolean().nullable().optional(),
    /** Push notifications say what the call was about (one line), not only who called. */
    pushSummary: z.boolean().optional(),
    /** An email when a teammate assigns a call to you. */
    assignedEmail: z.boolean().optional(),
    /** Setup emails while the workspace gets set up (the unsubscribe of those emails). */
    setupEmails: z.boolean().optional(),
  }),
  permission: 'call:read',
})

export const notificationsSetDefaults = defineAction({
  name: 'notifications.setDefaults',
  description:
    "Set the workspace's default new-call notifications: what a new teammate starts with (Email notifications › New teammates too, under Every call and under Calls assigned to them: `assignedEmail`). Members already in the workspace keep what they get now: changing the email or assigned-call default first sets it as their own for every member who still followed it.",
  input: z.object({
    email: z.boolean().optional(),
    browser: z.boolean().optional(),
    assignedEmail: z.boolean().optional(),
  }),
  permission: 'settings:write',
})

// Web Push (push notifications while Linedesk is closed). A browser's subscription is an endpoint at
// its push service plus two keys; whoever has them can send to that browser, so they are `sensitive`
// (never stored in the command log) and never returned. The browser recognises its own by pushDeviceId.
/** The browsers' push services (Chrome/Edge via FCM, Firefox, Safari, legacy Edge/Windows). */
const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com']
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com']

/**
 * Whether a push endpoint goes to a known push service: https on the default port, no user info,
 * and the parsed hostname equal to one of PUSH_HOSTS or ending in one of the suffixes. Anything else
 * would let a member make the server send requests to an address of their choosing.
 */
export function isPushServiceUrl(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  return PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some(suffix => host.endsWith(suffix))
}

const pushEndpoint = z
  .string()
  .max(2048)
  .refine(isPushServiceUrl, 'not a push service endpoint (FCM, Mozilla, Apple or Windows push over https)')

export const pushSubscribe = defineAction({
  name: 'push.subscribe',
  description: 'Get push notifications for new calls in this workspace on this browser.',
  input: z.object({
    endpoint: pushEndpoint,
    keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(128) }),
  }),
  permission: 'call:read',
  sensitive: ['endpoint', 'keys'],
})

// The Linedesk app (iOS, Android: apps/mobile) gets its pushes from Apple (APNs) and Google (FCM) instead: a device
// token per app install, stored like a browser's endpoint as `apns:<token>` or `fcm:<token>` (no keys). Whoever has a
// token can have pushes sent to that phone, so it is just as sensitive.
/** An APNs device token (hex), or an FCM registration token. */
const APNS_TOKEN = /^[0-9a-f]{64,200}$/i
const FCM_TOKEN = /^[A-Za-z0-9_:-]{20,4096}$/

/**
 * The Android notification channel of call pushes (the app makes it, FCM messages name it). Its lock-screen visibility
 * is private: the lock screen shows that a notification came, not who called or why. A channel's settings cannot be
 * changed once it exists, so the first one (`calls`, public on the lock screen) was replaced by this id (LIN-874).
 */
export const ANDROID_CALLS_CHANNEL = 'calls-v2'
/** The channel the app made before ANDROID_CALLS_CHANNEL; deleted on the phone when the new one is made. */
export const ANDROID_OLD_CALLS_CHANNEL = 'calls'

/** The endpoint a native device is stored under: `apns:<token>` (iOS) or `fcm:<token>` (Android). */
export const nativePushEndpoint = (platform: 'ios' | 'android', token: string) =>
  platform === 'ios' ? `apns:${token.toLowerCase()}` : `fcm:${token}`

/** Whether an endpoint is a native app's device (not a browser's push service). */
export const isNativePushEndpoint = (endpoint: string) =>
  (endpoint.startsWith('apns:') && APNS_TOKEN.test(endpoint.slice(5))) ||
  (endpoint.startsWith('fcm:') && FCM_TOKEN.test(endpoint.slice(4)))

export const pushRegisterDevice = defineAction({
  name: 'push.registerDevice',
  // i18n-ignore: API and MCP docs for agents and developers, not shown in the app
  description: 'Get push notifications for new calls in this workspace in the Linedesk app on this phone.',
  input: z
    .object({ platform: z.enum(['ios', 'android']), token: z.string().max(4096) })
    .refine(i => (i.platform === 'ios' ? APNS_TOKEN : FCM_TOKEN).test(i.token)),
  permission: 'call:read',
  sensitive: ['token'],
})

export const pushUnsubscribe = defineAction({
  name: 'push.unsubscribe',
  description:
    'Stop push notifications on this browser: in this workspace, or with `everywhere` in all of yours (sign-out).',
  input: z.object({
    // i18n-ignore: an input check for the app's own request, never shown to a person
    endpoint: z.union([pushEndpoint, z.string().max(4096).refine(isNativePushEndpoint, 'not a device')]),
    everywhere: z.boolean().optional(),
  }),
  permission: 'call:read',
  sensitive: ['endpoint'],
})

/** A browser's id among the caller's push devices: the start of the endpoint's SHA-256, so the endpoint itself never goes back. */
export async function pushDeviceId(endpoint: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(digest).slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('')
}
