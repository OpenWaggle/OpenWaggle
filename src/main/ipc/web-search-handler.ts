import * as Effect from 'effect/Effect'
import { appPaths } from '../host-shell/app-paths'
import { lazyModule } from '../utils/lazy-module'
import { hostHandle, typedHandle } from './typed-ipc'

/** The move's record and the MCP paths load when Settings first asks, not at startup. */
const loadUnopened = lazyModule(() => import('../adapters/secrets/keychain-secrets-unopened'))
const loadMcpPaths = lazyModule(() => import('../adapters/mcp/credentials/mcp-build-state-paths'))

/**
 * Settings > Web search keys (ADR 0077), relayed to the Session Host, which reads them when a Run
 * starts and is the one process that writes them (ADR 0079).
 */
export function registerWebSearchHandlers() {
  hostHandle('web-search:list-keys')
  hostHandle('web-search:save-key')
  hostHandle('web-search:remove-key')
  // The window moved the keychain-sealed keys and secrets, so it answers from its own record.
  typedHandle('secrets:unopened', () =>
    Effect.gen(function* () {
      const [{ unopenedKeychainSecrets }, { sharedMcpStateDirectory }] = yield* Effect.promise(() =>
        Promise.all([loadUnopened(), loadMcpPaths()]),
      )
      return yield* unopenedKeychainSecrets({
        userData: appPaths.userData(),
        sharedMcpDirectory: sharedMcpStateDirectory(),
      })
    }),
  )
}
