// Push notifications in the Linedesk app (iOS: APNs, Android: FCM; apps/api/src/native-push.ts sends them). The phone's
// permission, its device token (registered with push.registerDevice, endpoint `apns:<token>` / `fcm:<token>`), and a
// tap on a notification opening its call. The web push of browsers (../push.ts) does the same with a service worker.
import { ANDROID_CALLS_CHANNEL, ANDROID_OLD_CALLS_CHANNEL, nativePushEndpoint } from '@linedesk/actions'
import { readStored, writeStored } from '../../safeStorage.ts'
import { nativePlatform, type NativePlatform } from './platform.ts'
import { PushNotifications } from './plugins.ts'

export type NativePermission = 'granted' | 'denied' | 'default'

/** The token this phone registered last (it changes only with a new install or a reset): its endpoint on the server. */
const TOKEN_KEY = 'linedesk.nativePushToken'

/** The permission as last read from the phone (read() in settings/notificationPermission.ts is synchronous). */
let permission: NativePermission = 'default'
export const nativePermission = () => permission

const fromPlugin = (state: string): NativePermission =>
  state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'default'

/** Reads the phone's notification permission again. */
export async function readNativePermission(): Promise<NativePermission> {
  permission = fromPlugin((await PushNotifications.checkPermissions().catch(() => ({ receive: 'prompt' }))).receive)
  return permission
}

/** Asks the phone once (later calls only read what the person chose; they change it in the phone's settings). */
export async function askNativePermission(): Promise<NativePermission> {
  permission = fromPlugin((await PushNotifications.requestPermissions().catch(() => ({ receive: 'denied' }))).receive)
  return permission
}

/** This phone's endpoint on the server, or null before it registered. */
export function nativeEndpointHere(): string | null {
  const platform = nativePlatform()
  const token = readStored('local', TOKEN_KEY)
  return platform && token ? nativePushEndpoint(platform, token) : null
}

const REGISTER_WAIT_MS = 20_000

/** Android's lock-screen visibility of a channel: private shows that a notification came, not its text. */
const VISIBILITY_PRIVATE = 0

/**
 * Android's "Calls" channel (urgent calls make a sound and show on top; on the lock screen without who called or why),
 * and the older channel with the text on the lock screen goes. Making a channel that exists only updates its name.
 */
async function makeCallsChannel(callsChannelName: string) {
  if (nativePlatform() !== 'android') return
  await PushNotifications.createChannel({
    id: ANDROID_CALLS_CHANNEL,
    name: callsChannelName,
    importance: 5,
    visibility: VISIBILITY_PRIVATE,
  }).catch(() => {})
  await PushNotifications.deleteChannel({ id: ANDROID_OLD_CALLS_CHANNEL }).catch(() => {})
}

/**
 * At every start of the app, when the phone already allows notifications (never asks): the calls channel, so a phone
 * that had push on before keeps the sound and the pop-up of urgent calls.
 */
export async function prepareNativePush(callsChannelName: string): Promise<boolean> {
  if (!nativePlatform() || (await readNativePermission()) !== 'granted') return false
  await makeCallsChannel(callsChannelName)
  return true
}

/**
 * Registers the phone with Apple or Google and resolves with its token for push.registerDevice; Android gets its calls
 * channel first. `ask: false` (registering again at a start): only when the phone already allows notifications.
 */
export async function registerNativePush(
  callsChannelName: string,
  { ask = true }: { ask?: boolean } = {},
): Promise<{ platform: NativePlatform; token: string } | 'denied'> {
  const platform = nativePlatform()
  // i18n-ignore: never reached in a browser (the switch offers this only in the app)
  if (!platform) throw new Error('not in the app')
  if ((await (ask ? askNativePermission() : readNativePermission())) !== 'granted') return 'denied'
  await makeCallsChannel(callsChannelName)
  const token = await new Promise<string>((resolve, reject) => {
    // i18n-ignore: shown inside account.notify.pushFailed's {reason}, like the browser's own push errors
    const timer = setTimeout(() => reject(new Error('no answer from the push service')), REGISTER_WAIT_MS)
    void PushNotifications.addListener('registration', ({ value }) => {
      clearTimeout(timer)
      resolve(value)
    })
    void PushNotifications.addListener('registrationError', ({ error }) => {
      clearTimeout(timer)
      reject(new Error(error))
    })
    void PushNotifications.register().catch(reject)
  }).finally(() => void PushNotifications.removeAllListeners().then(listenForTaps))
  writeStored('local', TOKEN_KEY, token)
  return { platform, token }
}

/** On sign-out: the phone gets no more pushes (the server forgets it first, ../push.ts stopPushOnSignOut). */
export async function unregisterNativePush() {
  writeStored('local', TOKEN_KEY, null)
  await PushNotifications.unregister().catch(() => {})
}

let openCall: ((callId: string) => void) | null = null
function listenForTaps() {
  void PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const callId = (notification.data as { callId?: unknown } | undefined)?.callId
    if (typeof callId === 'string') openCall?.(callId)
  })
}

/** A tap on a notification opens its call (also when the tap started the app). */
export function onNativePushOpensCall(open: (callId: string) => void): () => void {
  if (!nativePlatform()) return () => {}
  if (!openCall) listenForTaps()
  openCall = open
  return () => {
    if (openCall === open) openCall = null
  }
}
