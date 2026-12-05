import { describe, expect, it, vi } from 'vitest'
import { OPENAI_SDK_IMPORTS } from '../openai-module-file'
import { loadOpenAiModule } from '../openai-module'
import * as standIn from '../openai-sdk'

const sdk = vi.hoisted(() => ({
  default: class OpenAI {
    readonly kind = 'openai'
  },
  AzureOpenAI: class AzureOpenAI {
    readonly kind = 'azure'
  },
}))

vi.mock('../openai-module', () => ({ loadOpenAiModule: vi.fn(() => sdk) }))

/**
 * What the main bundle resolves Pi's `openai` imports to. One test: the stand-in loads the emitted
 * file once for the module, so the order of its steps is the behaviour.
 */
describe('the stand-in for the OpenAI SDK', () => {
  it('exports the names Pi imports, each the SDK class of that name, and loads the file on the first construction', () => {
    expect(Object.keys(standIn).toSorted()).toEqual(Object.keys(OPENAI_SDK_IMPORTS).toSorted())
    expect(loadOpenAiModule).not.toHaveBeenCalled()

    const client: unknown = Reflect.construct(standIn.default, [])
    const azureClient: unknown = Reflect.construct(standIn.AzureOpenAI, [])

    expect(client).toBeInstanceOf(sdk.default)
    expect(client).toMatchObject({ kind: 'openai' })
    expect(azureClient).toBeInstanceOf(sdk.AzureOpenAI)
    expect(azureClient).toMatchObject({ kind: 'azure' })
    expect(loadOpenAiModule).toHaveBeenCalledTimes(1)
  })
})
