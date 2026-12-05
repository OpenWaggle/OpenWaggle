import { describe, expect, it, vi } from 'vitest'
import { registerPiBundledBedrockProvider } from '../pi-bundled-bedrock'

const piBedrock = vi.hoisted<{
  loaders: unknown[]
  warnings: { message: string; data: unknown }[]
}>(() => ({ loaders: [], warnings: [] }))

vi.mock('@earendil-works/pi-ai/api/bedrock-converse-stream.lazy', () => ({
  setBedrockProviderLoader: (load: unknown) => {
    piBedrock.loaders.push(load)
  },
}))

// Pi's Bedrock module as it is when aws-sdk-module.js is missing: its evaluation throws.
vi.mock('@earendil-works/pi-ai/bedrock-provider', () => ({
  get bedrockProviderModule() {
    throw new Error("Cannot find module '/app/out/main/aws-sdk-module.js'")
  },
}))

vi.mock('../../../logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../logger')>()
  return {
    ...original,
    createLogger: (namespace: string) => ({
      ...original.createLogger(namespace),
      warn: (message: string, data?: unknown) => {
        piBedrock.warnings.push({ message, data })
      },
    }),
  }
})

/** The loader the registration handed Pi. */
function registeredLoader() {
  const [load] = piBedrock.loaders
  if (typeof load !== 'function') throw new Error('No Bedrock loader was registered.')
  return () => Promise.resolve<unknown>(load())
}

describe('Pi bundled Bedrock registration when its module cannot load', () => {
  // Pi turns the rejection into the request's error message and logs nothing itself.
  it('fails every Bedrock request with the reason and logs it once', async () => {
    registerPiBundledBedrockProvider()

    await expect(registeredLoader()()).rejects.toThrow('aws-sdk-module.js')
    await expect(registeredLoader()()).rejects.toThrow('aws-sdk-module.js')

    expect(piBedrock.warnings).toEqual([
      {
        message: 'Could not load Amazon Bedrock; its requests fail in this process',
        data: { error: "Cannot find module '/app/out/main/aws-sdk-module.js'" },
      },
    ])
  })
})
