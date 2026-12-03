// Where a sign-up came from (attribution.ts, LIN-910): the first landing that says something is kept and sent.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureAttribution, clearAttribution, landingAttribution, readAttribution } from './attribution.ts'

const where = (search: string, referrer = '') => ({ search, referrer, host: 'app.linedesk.ai' })

const memory = () => {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memory())
  vi.stubGlobal('sessionStorage', memory())
})
afterEach(() => vi.unstubAllGlobals())

describe('landingAttribution', () => {
  it('reads the utm words, lower case', () => {
    expect(
      landingAttribution('?utm_source=HackerNews&utm_medium=Social&utm_campaign=show-hn', '', 'app.linedesk.ai'),
    ).toEqual({
      utmSource: 'hackernews',
      utmMedium: 'social',
      utmCampaign: 'show-hn',
    })
  })

  it('keeps the referrer as a host only, never a path or query', () => {
    expect(landingAttribution('', 'https://www.reddit.com/r/selfhosted/comments/x?y=1', 'app.linedesk.ai')).toEqual({
      referrer: 'reddit.com',
    })
  })

  it('ignores the app itself, a sign-in provider and a non-web referrer', () => {
    for (const ref of [
      'https://app.linedesk.ai/signup',
      'https://accounts.google.com/',
      'android-app://com.x',
      'nonsense',
    ])
      expect(landingAttribution('', ref, 'app.linedesk.ai')).toEqual({})
  })
})

describe('captureAttribution', () => {
  it('keeps the first landing that says something, and not a later one', () => {
    captureAttribution(1000, where('?utm_source=hn'))
    sessionStorage.clear()
    captureAttribution(2000, where('?utm_source=reddit'))
    expect(readAttribution(3000)).toEqual({ utmSource: 'hn' })
  })

  it('a direct visit keeps nothing, so a later campaign visit still counts', () => {
    captureAttribution(1000, where(''))
    expect(readAttribution(1500)).toBeUndefined()
    captureAttribution(2000, where('?utm_source=x'))
    expect(readAttribution(2500)).toEqual({ utmSource: 'x' })
  })

  it('the referrer counts only on the first load of a tab (a sign-in return is no landing)', () => {
    captureAttribution(1000, where(''))
    captureAttribution(2000, where('', 'https://news.ycombinator.com/'))
    expect(readAttribution(2500)).toBeUndefined()
  })

  it('is forgotten after 30 days and after the sign-up', () => {
    captureAttribution(1000, where('?utm_source=hn'))
    expect(readAttribution(1000 + 31 * 24 * 3_600_000)).toBeUndefined()
    clearAttribution()
    expect(readAttribution(1500)).toBeUndefined()
  })
})
