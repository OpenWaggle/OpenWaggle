/**
 * Settings > Web search keys as Session Host operations (ADR 0077, ADR 0079). The Host reads the
 * keys when a Run starts, so it is also the one process that writes them: the file is
 * `userData/web-search-keys.json`, encrypted as the MCP secret vault is.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'
import { webSearchService } from '@shared/types/web-search'
import * as Effect from 'effect/Effect'
import { McpVaultError } from '../ports/mcp-errors'
import { lazyModule } from '../utils/lazy-module'

/**
 * The key store brings the encrypted MCP vault and the keychain, so it loads on the first key
 * request, not when the Host starts.
 */
const loadKeyStore = lazyModule(() => import('../adapters/web-search/web-search-key-store'))

async function keyStore() {
  const module = await loadKeyStore()
  return module.webSearchKeyStore()
}

const saveKeyPattern = { service: P.string, key: P.string }

function serviceName(service: string) {
  return webSearchService(service)?.name ?? (service === 'datalab' ? 'Datalab' : service)
}

/**
 * The store's failure in the user's words; it never carries the key. The encrypted store's own
 * messages name MCP secrets, so a keychain failure is said here instead.
 */
function keyStoreFailure(action: 'save' | 'remove', service: string) {
  return (cause: unknown) => {
    const reason =
      cause instanceof McpVaultError
        ? ' The system keychain is locked or not available.'
        : cause instanceof Error
          ? ` ${cause.message}`
          : ''
    return new Error(`OpenWaggle could not ${action} the ${serviceName(service)} key.${reason}`)
  }
}

function refused(message: string) {
  return Effect.fail(new Error(message))
}

/** The services with a saved key; a key itself never leaves the Host. */
export function listWebSearchKeysOperation() {
  return Effect.tryPromise({
    try: async () => (await keyStore()).savedServices(),
    catch: (cause) => new Error('OpenWaggle could not read the web search keys.', { cause }),
  })
}

export function saveWebSearchKeyOperation(input: unknown) {
  if (!isMatching(saveKeyPattern, input)) return refused('A web search key needs a service.')
  return Effect.tryPromise({
    try: async () => (await keyStore()).save({ service: input.service, key: input.key }),
    catch: keyStoreFailure('save', input.service),
  })
}

export function removeWebSearchKeyOperation(service: unknown) {
  if (typeof service !== 'string') return refused('Name the service whose key to remove.')
  return Effect.tryPromise({
    try: async () => (await keyStore()).remove(service),
    catch: keyStoreFailure('remove', service),
  })
}
