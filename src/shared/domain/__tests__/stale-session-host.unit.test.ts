import { describe, expect, it } from 'vitest'
import {
  judgeStaleSessionHost,
  type StaleSessionHostVerdict,
  type UserLookupResult,
  userLookupFromOutput,
} from '../stale-session-host'

describe('judgeStaleSessionHost (ADR 0110)', () => {
  it.each([
    ['ok', 'ok', 'not-stale'],
    ['failed', 'ok', 'stale'],
    ['unknown', 'ok', 'unknown'],
    // A client in an ended login cannot tell, and a Host it started would be stale too.
    ['ok', 'failed', 'own-login-ended'],
    ['failed', 'failed', 'own-login-ended'],
    ['unknown', 'failed', 'own-login-ended'],
    ['ok', 'unknown', 'unknown'],
    ['failed', 'unknown', 'unknown'],
    ['unknown', 'unknown', 'unknown'],
  ] satisfies [UserLookupResult, UserLookupResult, StaleSessionHostVerdict][])(
    'judges a Host lookup %s against an own lookup %s as %s',
    (host, own, verdict) => {
      expect(judgeStaleSessionHost({ host, own })).toBe(verdict)
    },
  )
})

describe('userLookupFromOutput', () => {
  it.each([
    ['ada\n', 'ok'],
    ['501\n', 'failed'],
    ['501', 'failed'],
    ['', 'unknown'],
    ['ada\nbob\n', 'unknown'],
    // Another number is a name that happens to be numeric, not this user's ID.
    ['502\n', 'ok'],
  ] satisfies [string, UserLookupResult][])('reads %j as %s', (output, result) => {
    expect(userLookupFromOutput(output, 501)).toBe(result)
  })
})
