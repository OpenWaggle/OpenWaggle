import { describe, expect, it, vi } from 'vitest'
import { registerPiBundledBedrockProvider } from '../pi-bundled-bedrock'

// The setter is mocked to capture the loaders, and the retry to show what it wraps.
// `bedrock-provider` stays real, so the type checker reports a change to the shape of
// bedrockProviderModule; its factory counts how often it is loaded.
const piBedrock = vi.hoisted(() => ({
  loaders: new Array<unknown>(),
  providerLoads: 0,
}))

vi.mock('@earendil-works/pi-ai/api/bedrock-converse-stream.lazy', () => ({
  setBedrockProviderLoader: (load: unknown) => {
    piBedrock.loaders.push(load)
  },
}))

vi.mock('@earendil-works/pi-ai/bedrock-provider', async (importOriginal) => {
  piBedrock.providerLoads += 1
  return await importOriginal()
})

vi.mock('../pi-bedrock-credential-retry', () => ({
  withExpiredCredentialRetry: (stream: unknown, options: unknown) => ({ retried: stream, options }),
}))

/** The loader the registration handed Pi. */
function registeredLoader() {
  const [load] = piBedrock.loaders
  if (typeof load !== 'function') throw new Error('No Bedrock loader was registered.')
  return () => Promise.resolve<unknown>(load())
}

describe('Pi bundled Bedrock registration', () => {
  // Pi's Bedrock module brings the AWS SDK's stand-in, which requires aws-sdk-module.js: loaded at
  // registration, which runs as the runtime starts, every process would load the SDK.
  it('registers a loader exactly once and loads nothing of Pi Bedrock module', async () => {
    registerPiBundledBedrockProvider()
    registerPiBundledBedrockProvider()
    // An import the registration started would load the module only once it settles.
    await vi.dynamicImportSettled()

    expect(piBedrock.loaders).toHaveLength(1)
    expect(piBedrock.providerLoads).toBe(0)
  })

  // Every Bedrock caller (Runs, cache warming, Title generation, compaction) goes through this
  // loader, so each stream fails over expired credentials once, after dropping the clients (#357).
  it('loads both streams on the first request, each retried with the clients it clears', async () => {
    const provider = await import('@earendil-works/pi-ai/bedrock-provider')

    const streams = await registeredLoader()()

    expect(streams).toEqual({
      stream: {
        retried: provider.bedrockProviderModule.stream,
        options: { invalidateClients: provider.clearBedrockClients },
      },
      streamSimple: {
        retried: provider.bedrockProviderModule.streamSimple,
        options: { invalidateClients: provider.clearBedrockClients },
      },
    })
  })

  it('hands every later request the streams it loaded first', async () => {
    const first = await registeredLoader()()
    const second = await registeredLoader()()

    expect(second).toBe(first)
    expect(piBedrock.providerLoads).toBe(1)
  })
})
