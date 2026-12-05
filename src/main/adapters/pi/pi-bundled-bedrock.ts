import { setBedrockProviderLoader } from '@earendil-works/pi-ai/api/bedrock-converse-stream.lazy'
import { createLogger } from '../../logger'
import { withExpiredCredentialRetry } from './pi-bedrock-credential-retry'

const logger = createLogger('pi/bedrock')

let registered = false
let loadedStreams: ReturnType<typeof loadBedrockStreams> | undefined

/**
 * Pi's Bedrock Converse streams. Both make a request that failed on expired AWS credentials once
 * more before failing it, after dropping the cached Bedrock clients so the credentials are
 * resolved again (#357). Every Bedrock caller (Runs, cache warming, Title generation, compaction)
 * goes through the loader below, so they share the cached clients.
 */
async function loadBedrockStreams() {
  // A literal import, which the main build inlines: Pi's Bedrock module, and the AWS SDK it
  // imports from aws-sdk-module.js beside the bundle (aws-sdk/aws-sdk.ts), load only now.
  const { bedrockProviderModule, clearBedrockClients } =
    await import('@earendil-works/pi-ai/bedrock-provider')
  return {
    ...bedrockProviderModule,
    stream: withExpiredCredentialRetry(bedrockProviderModule.stream, {
      invalidateClients: clearBedrockClients,
    }),
    streamSimple: withExpiredCredentialRetry(bedrockProviderModule.streamSimple, {
      invalidateClients: clearBedrockClients,
    }),
  }
}

/**
 * Pi loads the Amazon Bedrock Converse implementation through a deliberately
 * bundler-opaque dynamic import so browser/Bun bundlers cannot pull the
 * Node-only AWS SDK into their output. OpenWaggle bundles pi-ai into the
 * Electron main chunk, so that dynamic specifier resolves next to
 * out/main/index.js — where the chunk was never emitted — and every Bedrock
 * request fails with "Cannot find module .../bedrock-converse-stream.js".
 *
 * Register a loader with a literal import of the implementation before the first Bedrock stream
 * (Pi's own form for Node bundles, `lazy-bedrock-provider`), so the lazy loader uses it and skips
 * the unresolvable import, and no process evaluates the implementation, or loads the AWS SDK,
 * before its first Bedrock request. Pi reads the loader per stream call and never memoizes it, so
 * registering any time before a request is issued is sufficient. Called wherever a ModelRuntime
 * is made (pi-provider-catalog.ts, pi-session-title-generator.ts); the guard makes repeats free.
 *
 * A load that fails, as when aws-sdk-module.js is missing, stays failed for the process: the
 * bundle keeps the error of a module that threw while it was evaluated. Pi turns it into the
 * request's error message and logs nothing, so it is logged here, once.
 */
export function registerPiBundledBedrockProvider() {
  if (registered) {
    return
  }

  setBedrockProviderLoader(() => {
    loadedStreams ??= loadBedrockStreams().catch((error: unknown) => {
      logger.warn('Could not load Amazon Bedrock; its requests fail in this process', {
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    })
    return loadedStreams
  })
  registered = true
}
