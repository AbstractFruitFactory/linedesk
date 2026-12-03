// Links that open the Linedesk app (universal links / app links): only the start page loads in the app's web view.
import { describe, expect, it } from 'vitest'
import { pageToOpen } from './init.ts'

const origin = 'https://app.linedesk.ai'

describe('pageToOpen', () => {
  it('opens the start page of the own server, with the page in the hash', () => {
    expect(pageToOpen('https://app.linedesk.ai/', origin)).toBe(true)
    expect(pageToOpen('https://app.linedesk.ai/#call/call_1', origin)).toBe(true)
    expect(pageToOpen('https://app.linedesk.ai/?ref=email#settings/notifications', origin)).toBe(true)
  })

  it('never the sign-in hand-back, another path or another server', () => {
    expect(pageToOpen('https://app.linedesk.ai/app-sign-in/back?code=x', origin)).toBe(false)
    expect(pageToOpen('https://app.linedesk.ai/v1/actions/push.subscribe', origin)).toBe(false)
    expect(pageToOpen('https://app.linedesk.ai/api/auth/sign-out', origin)).toBe(false)
    expect(pageToOpen('https://app.linedesk.ai/app-sign-in', origin)).toBe(false)
    expect(pageToOpen('https://evil.example/', origin)).toBe(false)
    expect(pageToOpen('http://app.linedesk.ai/', origin)).toBe(false)
    expect(pageToOpen('not a url', origin)).toBe(false)
  })
})
