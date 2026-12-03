// The first start after installing, so nothing more is to set up by hand:
// - macOS: an app started from the .dmg or Downloads offers to move itself to Applications (and starts again there),
//   so it stays, updates and opens links. Asked once, with the web app's words (bridge.ts Labels).
// - Open at login, on by default from the first start (the app notifies about calls only while it runs); the person
//   turns it off in User settings › Profile. Started at login, the app stays in the Dock or tray without a window.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog } from 'electron'
import type { Labels } from './bridge.ts'

const HIDDEN_ARG = '--hidden'
const stateFile = () => join(app.getPath('userData'), 'install-state.json')

type State = { loginItemSet?: boolean; moveAsked?: boolean }

function readState(): State {
  try {
    return JSON.parse(readFileSync(stateFile(), 'utf8')) as State
  } catch {
    return {}
  }
}

function writeState(next: State) {
  try {
    writeFileSync(stateFile(), JSON.stringify({ ...readState(), ...next }))
  } catch {
    // A read-only data folder: asked again next time.
  }
}

/** Login items only make sense for an installed app (not `electron .` in development). */
const installed = () => app.isPackaged && (process.platform === 'darwin' || process.platform === 'win32')

export function openAtLogin(): boolean {
  if (!installed()) return false
  return app.getLoginItemSettings(process.platform === 'win32' ? { args: [HIDDEN_ARG] } : undefined).openAtLogin
}

export function setOpenAtLogin(on: boolean) {
  if (!installed()) return
  app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN_ARG] })
  writeState({ loginItemSet: true })
}

/** On the first start of an installed app: open at login. */
export function firstStart() {
  if (!installed() || readState().loginItemSet) return
  setOpenAtLogin(true)
}

/** Started by the system at login: no window, the app waits in the Dock or tray for calls. */
export function startedAtLogin(): boolean {
  if (process.argv.includes(HIDDEN_ARG)) return true
  return process.platform === 'darwin' && app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin === true
}

/** macOS: once, an app outside Applications offers to move there (it quits and starts again from there). */
export async function offerMoveToApplications(labels: Labels) {
  if (process.platform !== 'darwin' || !app.isPackaged || app.isInApplicationsFolder() || readState().moveAsked) return
  writeState({ moveAsked: true })
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: labels.moveTitle,
    detail: labels.moveText,
    buttons: [labels.moveButton, labels.notNow],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 0) {
    try {
      app.moveToApplicationsFolder()
    } catch {
      // Not allowed (another copy is open there, or no rights): it keeps running from here.
    }
  }
}
