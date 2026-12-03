// LIN-900: no alert email about your own change while another admin hears of it; keys and impersonation always tell.
import { describe, expect, it } from 'vitest'
import { ownChange, withoutActor } from './admin-alert-actor.ts'

describe('withoutActor', () => {
  const admins = ['ada@example.com', 'bob@example.com']
  it('leaves out the admin who made the change', () => {
    expect(withoutActor(admins, { email: 'Ada@example.com' })).toEqual(['bob@example.com'])
  })
  it('keeps everyone for the operator, an unknown actor or none', () => {
    expect(withoutActor(admins, { operator: true })).toEqual(admins)
    expect(withoutActor(admins, { email: null })).toEqual(admins)
    expect(withoutActor(admins, undefined)).toEqual(admins)
  })
  it('keeps the only admin: nobody else would hear of it', () => {
    expect(withoutActor(['ada@example.com'], { email: 'ada@example.com' })).toEqual(['ada@example.com'])
  })
})

describe('ownChange', () => {
  const who = { email: 'ada@example.com' }
  it('is the person in their own session', () => {
    expect(ownChange({ sessionId: 's' }, who)).toBe(who)
  })
  it('is nobody without a session, for a key or an impersonation', () => {
    expect(ownChange({}, who)).toBeUndefined()
    expect(ownChange({ sessionId: 's', setupKeyId: 'k' }, who)).toBeUndefined()
    expect(ownChange({ sessionId: 's', apiKeyId: 'k' }, who)).toBeUndefined()
    expect(ownChange({ sessionId: 's', personalKeyId: 'k' }, who)).toBeUndefined()
    expect(ownChange({ sessionId: 's', impersonation: { by: 'x' } }, who)).toBeUndefined()
  })
})
