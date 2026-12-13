import { describe, expect, it } from 'vitest'
import { userFacingErrorText } from '../user-facing-error'

describe('userFacingErrorText', () => {
  it('shortens the home directory and redacts secrets', () => {
    expect(
      userFacingErrorText('failed in /Users/qa/app with token=abcdef123456', '/Users/qa'),
    ).toBe('failed in ~/app with token=[REDACTED]')
  })

  it('leaves paths alone without a home directory', () => {
    expect(userFacingErrorText('failed in /Users/qa/app', null)).toBe('failed in /Users/qa/app')
  })

  it('bounds the text', () => {
    const text = userFacingErrorText('x'.repeat(700), null)
    expect(text).toHaveLength(601)
    expect(text.endsWith('…')).toBe(true)
  })
})
