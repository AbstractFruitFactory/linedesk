import { describe, expect, it } from 'vitest'
import { partnerBrandInput } from './partner-brand.ts'

describe('partnerBrandInput', () => {
  const base = {
    partnerId: 'p_1',
    name: 'Cascade Desk',
    color: '#0f766e',
    supportEmail: 'Help@Cascade.example',
    termsUrl: 'https://cascade.example/terms',
    privacyUrl: null,
  }

  it('accepts a brand and lower-cases the support email', () => {
    const parsed = partnerBrandInput.parse(base)
    expect(parsed.supportEmail).toBe('help@cascade.example')
  })

  it.each([
    'http://cascade.example/terms',
    'javascript:alert(1)',
    'https://user:pw@cascade.example/terms',
    'cascade.example/terms',
    `https://cascade.example/${'a'.repeat(500)}`,
  ])('refuses the link %s', termsUrl => {
    expect(partnerBrandInput.safeParse({ ...base, termsUrl }).success).toBe(false)
  })

  it('refuses a support email that is not one', () => {
    expect(partnerBrandInput.safeParse({ ...base, supportEmail: 'help' }).success).toBe(false)
  })
})
