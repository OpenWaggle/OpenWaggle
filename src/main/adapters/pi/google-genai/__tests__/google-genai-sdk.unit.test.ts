import { describe, expect, it, vi } from 'vitest'
import { GOOGLE_GENAI_SDK_IMPORTS } from '../google-genai-module-file'
import * as standIn from '../google-genai-sdk'

const sdk = vi.hoisted(() => ({
  GoogleGenAI: class GoogleGenAI {},
  ResourceScope: { COLLECTION: 'COLLECTION' },
  FinishReason: { STOP: 'STOP' },
  FunctionCallingConfigMode: { AUTO: 'AUTO' },
  ThinkingLevel: { LOW: 'LOW' },
}))

vi.mock('../google-genai-module', () => ({ loadGoogleGenAiModule: vi.fn(() => sdk) }))

/** What the main bundle resolves Pi's `@google/genai` imports to. */
describe('the stand-in for the Google GenAI SDK', () => {
  it('exports the names Pi imports, each the SDK export of that name', () => {
    expect(Object.keys(standIn).toSorted()).toEqual(
      Object.keys(GOOGLE_GENAI_SDK_IMPORTS).toSorted(),
    )
    expect(standIn.GoogleGenAI).toBe(sdk.GoogleGenAI)
    expect(standIn.ResourceScope).toBe(sdk.ResourceScope)
    expect(standIn.FinishReason).toBe(sdk.FinishReason)
    expect(standIn.FunctionCallingConfigMode).toBe(sdk.FunctionCallingConfigMode)
    expect(standIn.ThinkingLevel).toBe(sdk.ThinkingLevel)
  })
})
