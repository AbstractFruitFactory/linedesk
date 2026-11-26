// Workspace settings › General › Recordings with recording off on the server: the saved choices stay as they are but greyed out, and one
// note says what turns recording on (a link to Server admin › Providers for an instance admin, "ask" for everyone else).
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { setProviderAudience } from '../providerAudience.ts'

const settings = vi.hoisted(() => ({
  data: {
    recordingOn: false,
    recordingRetentionDays: 0,
  } as Record<string, unknown>,
}))
vi.mock('./settings-api.ts', () => ({
  useWorkspaceSettings: () => ({ data: settings.data, error: null, reload: async () => {} }),
  patchWorkspaceSettings: vi.fn(),
}))
vi.mock('../store.tsx', () => ({ useRun: () => vi.fn() }))

const { Recordings } = await import('./Recordings.tsx')

const render = (recordingOn: boolean, canEdit = true) => {
  settings.data = { ...settings.data, recordingOn }
  return renderToStaticMarkup(<Recordings canEdit={canEdit} toast={() => {}} />)
}
const disabledControls = (html: string) => (html.match(/disabled=""/g) ?? []).length

afterEach(() => setProviderAudience('member'))

test('recording off on the server: a note says so, the saved choices stay but cannot change', () => {
  const html = render(false)
  expect(html).toContain('Recording is off on this server.')
  expect(html).toContain('Ask your server admin to turn on recording.')
  expect(html).not.toContain('#admin/providers/recording')
  // The retention select, kept as saved. The recording notice is each assistant's (Assistant › Rules, LIN-710).
  expect(disabledControls(html)).toBe(1)
  expect(html).not.toContain('Say that the call may be recorded')
})

test('an instance admin gets the link to the place that turns recording on', () => {
  setProviderAudience('admin')
  const html = render(false)
  expect(html).toContain('href="#admin/providers/recording"')
  expect(html).not.toContain('Ask your server admin')
})

test('recording on: no note, the controls work as before', () => {
  const html = render(true)
  expect(html).not.toContain('Recording is off on this server.')
  expect(disabledControls(html)).toBe(0)
  // A member still reads it only.
  expect(disabledControls(render(true, false))).toBe(1)
})

test('a member sees why nothing changes, once at the top, also with recording off on the server', () => {
  for (const on of [true, false]) {
    const html = render(on, false)
    expect(html.split('Only admins can change these settings.').length - 1).toBe(1)
    expect(html).not.toContain('Only admins can change this.')
  }
  expect(render(true)).not.toContain('Only admins can change')
})

test('law hints by setting and country: only notes, every control stays usable (A4, A5)', () => {
  const eu = "In the EU and the UK, recording a call usually needs the caller's consent"
  const long = 'Privacy laws such as the GDPR'
  const at = (data: Record<string, unknown>) => {
    settings.data = { ...settings.data, ...data }
    return render(true).replaceAll('&#x27;', "'")
  }
  // The US, 90 days, notice on: nothing.
  let html = at({ resolvedCountry: 'US', recordingRetentionDays: 90 })
  for (const hint of [eu, long]) expect(html).not.toContain(hint)
  // Germany: the consent hint; kept forever: the retention hint too.
  expect(at({ resolvedCountry: 'DE', recordingRetentionDays: 90 })).toContain(eu)
  html = at({ resolvedCountry: 'DE', recordingRetentionDays: null })
  expect(html).toContain(eu)
  expect(html).toContain(long)
  expect(at({ resolvedCountry: 'US', recordingRetentionDays: 365 })).toContain(long)
  // Don't keep: nothing is recorded, so no hint.
  html = at({ resolvedCountry: 'DE', recordingRetentionDays: 0 })
  for (const hint of [eu, long]) expect(html).not.toContain(hint)
  expect(disabledControls(html)).toBe(0)
})
