import { isMatching, P } from '@diegogbrisa/ts-match'
import { webSearchService } from '@shared/types/web-search'
import * as Effect from 'effect/Effect'
import { webSearchKeyStore } from '../adapters/web-search/web-search-key-store'
import { McpVaultError } from '../ports/mcp-errors'
import { typedHandle } from './typed-ipc'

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

/**
 * Settings > Web search keys (ADR 0076), handled by the desktop app: the key store is a file in
 * this build's user data, which the Session Host reads when a Run starts.
 */
export function registerWebSearchHandlers() {
  typedHandle('web-search:list-keys', () =>
    Effect.tryPromise({
      try: () => webSearchKeyStore().savedServices(),
      catch: (cause) => new Error('OpenWaggle could not read the web search keys.', { cause }),
    }),
  )
  typedHandle('web-search:save-key', (_event, input: unknown) => {
    if (!isMatching(saveKeyPattern, input)) return refused('A web search key needs a service.')
    return Effect.tryPromise({
      try: () => webSearchKeyStore().save({ service: input.service, key: input.key }),
      catch: keyStoreFailure('save', input.service),
    })
  })
  typedHandle('web-search:remove-key', (_event, service: unknown) => {
    if (typeof service !== 'string') return refused('Name the service whose key to remove.')
    return Effect.tryPromise({
      try: () => webSearchKeyStore().remove(service),
      catch: keyStoreFailure('remove', service),
    })
  })
}
