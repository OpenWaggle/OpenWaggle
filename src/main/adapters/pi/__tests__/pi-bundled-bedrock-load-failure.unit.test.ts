import { describe, expect, it, vi } from 'vitest'
import { registerPiBundledBedrockProvider } from '../pi-bundled-bedrock'

const piBedrock = vi.hoisted<{ loaders: unknown[] }>(() => ({ loaders: [] }))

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

/** The loader the registration handed Pi. */
function registeredLoader() {
  const [load] = piBedrock.loaders
  if (typeof load !== 'function') throw new Error('No Bedrock loader was registered.')
  return () => Promise.resolve<unknown>(load())
}

describe('Pi bundled Bedrock registration when its module cannot load', () => {
  // Pi turns the rejection into the request's error message, so it must carry the reason.
  it('fails every Bedrock request with the reason the module did not load', async () => {
    registerPiBundledBedrockProvider()

    await expect(registeredLoader()()).rejects.toThrow('aws-sdk-module.js')
    await expect(registeredLoader()()).rejects.toThrow('aws-sdk-module.js')
  })
})
