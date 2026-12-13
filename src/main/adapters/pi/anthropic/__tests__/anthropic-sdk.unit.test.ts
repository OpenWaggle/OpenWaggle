import { describe, expect, it, vi } from 'vitest'
import { ANTHROPIC_SDK_IMPORTS } from '../anthropic-module-file'
import * as standIn from '../anthropic-sdk'

const sdk = vi.hoisted(() => ({
  default: class Anthropic {
    static readonly APIError = class APIError extends Error {}
  },
}))

vi.mock('../anthropic-module', () => ({ loadAnthropicModule: vi.fn(() => sdk) }))

/** What the main bundle resolves Pi's `@anthropic-ai/sdk` imports to. */
describe('the stand-in for the Anthropic SDK', () => {
  // Pi declares `class PiAnthropic extends Anthropic` and reads `Anthropic.APIError` for
  // `instanceof`: both need the SDK's own class, not a proxy of it.
  it('exports the names Pi imports, each the SDK export of that name itself', () => {
    expect(Object.keys(standIn).toSorted()).toEqual(Object.keys(ANTHROPIC_SDK_IMPORTS).toSorted())
    expect(standIn.default).toBe(sdk.default)
  })
})
