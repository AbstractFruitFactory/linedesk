// Nothing is bought in the iOS and Android app (LIN-874; App Store 3.1.1 and 3.1.3(b), Google Play payments policy):
// there the Billing section, the sign-up for a new bill, the trial link, the partner's Activate step and the plan
// step's price and button are gone, while the web keeps them. Account deletion is one row away from Account.
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Activation, Me } from './auth.ts'

const native = vi.hoisted(() => ({ on: false }))
vi.mock('./native/mobile/platform.ts', () => ({
  isNativeApp: () => native.on,
  nativePlatform: () => (native.on ? 'ios' : null),
}))
vi.mock('./store.tsx', () => ({ useAssistantName: () => 'Maya' }))
vi.mock('./checkout.ts', () => ({ goToCheckout: vi.fn() }))
vi.mock('./shell/TermsUpdate.tsx', () => ({ askTermsAgain: vi.fn() }))

const { workspaceBillingView } = await import('./settings/billingModel.ts')
const { newWorkspaceChoice } = await import('./NoWorkspace.tsx')
const { trialLinkRequest } = await import('./onboarding/TrialLink.tsx')
const { partnerSetupSteps } = await import('./partner/PartnerSetup.tsx')
const { ActivateStep } = await import('./onboarding/ActivateStep.tsx')
const { DeleteAccount, DANGER_ZONE_HASH } = await import('./settings/account/index.tsx')

afterEach(() => {
  native.on = false
})

const both = <T,>(read: () => T) => {
  native.on = false
  const web = read()
  native.on = true
  const app = read()
  return { web, app }
}

const activation = {
  planCents: 1100,
  interval: 'month',
  trialDays: 14,
  firstChargeAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
  reminderDays: [7, 1],
  includedMinutes: 50,
  standardMicrosPerMinute: 50_000,
  prices: null,
  terms: { termsUrl: 'https://example.test/terms', termsVersion: 't1', privacyUrl: null, privacyVersion: null },
} as unknown as Activation

const owner = (over: Partial<NonNullable<Me['workspace']>> = {}) =>
  ({
    actorId: 'u1',
    permissions: ['billing:manage', 'settings:write'],
    workspace: { id: 'ws_1', name: 'Brightwater Plumbing', billingState: 'active', billingOn: true, ...over },
    impersonation: null,
    newWorkspace: { interval: 'year', trial: true, waiting: null },
  }) as unknown as Me

const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('in the iOS and Android app', () => {
  test('no Billing section (and so no trial countdown in the inbox), on the web as before', () => {
    expect(both(() => workspaceBillingView(owner()))).toEqual({ web: 'owner', app: null })
    expect(both(() => workspaceBillingView(owner({ billingState: null })))).toEqual({ web: 'none', app: null })
  })

  test('"New workspace…" opens no sign-up for a new bill; finishing one already made still opens', () => {
    expect(both(() => newWorkspaceChoice(owner())?.kind ?? null)).toEqual({ web: 'signup', app: null })
    const waiting = { ...owner(), newWorkspace: { interval: 'year', trial: true, waiting: { id: 'ws_2', name: 'B' } } }
    expect(both(() => newWorkspaceChoice(waiting as unknown as Me)?.kind)).toEqual({ web: 'finish', app: 'finish' })
  })

  test('the Start your free trial link opens no dialog', () => {
    const me = owner({ billingState: 'pending_payment', activation })
    const hash = '#workspace/billing?start-trial=1'
    expect(both(() => trialLinkRequest(me, hash)?.kind ?? null)).toEqual({ web: 'start', app: null })
  })

  test("White-label Cloud's setup ends at the clients, without the Activate step", () => {
    const data = { bill: { status: 'pending_payment', mine: true } } as Parameters<typeof partnerSetupSteps>[0]
    expect(both(() => partnerSetupSteps(data))).toEqual({
      web: ['agency', 'clients', 'activate'],
      app: ['agency', 'clients'],
    })
  })

  test('the plan step shows no plan, price or button that starts one, only a neutral line', () => {
    const me = owner({ billingState: 'pending_payment', activation })
    const render = () =>
      plain(
        renderToStaticMarkup(<ActivateStep me={me} onBack={() => {}} onTermsChanged={() => {}} onReload={() => {}} />),
      )
    const { web, app } = both(render)
    expect(web).toContain('Start your free trial')
    expect(web).toContain('$11')
    expect(app).toContain('This workspace is not active yet.')
    expect(app).toContain('Check again')
    for (const word of ['trial', 'Trial', '$', 'Checkout', 'card', 'http', 'web', 'plan'])
      expect(app).not.toContain(word)
  })
})

test('Account › Profile: Delete account says what happens and leads to the Danger zone', () => {
  const html = renderToStaticMarkup(<DeleteAccount />)
  expect(html).toContain(`href="${DANGER_ZONE_HASH}"`)
  expect(plain(html)).toContain('Delete account')
  expect(plain(html)).toContain('Workspace settings › Danger zone')
})
