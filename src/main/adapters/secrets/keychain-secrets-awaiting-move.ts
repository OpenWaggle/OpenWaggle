import * as NodeServices from '@effect/platform-node/NodeServices'
import * as Effect from 'effect/Effect'
import { appPaths } from '../../host-shell/app-paths'
import { createLogger } from '../../logger'
import { sharedMcpStateDirectory } from '../mcp/credentials/mcp-build-state-paths'
import {
  type KeychainSecretLocations,
  keychainSourceNames,
  pendingKeychainSecretSources,
} from './keychain-secret-sources'

const logger = createLogger('host-secrets/keychain-move')

/**
 * The names of the secrets an older version sealed with the keychain that the desktop app has not
 * moved to this Host yet (ADR 0084), read without the keychain. A Host the CLI started before the
 * desktop app ran once goes without them until it does; its log says which.
 */
export const keychainSecretsAwaitingMove = (locations: KeychainSecretLocations) =>
  Effect.gen(function* () {
    const pending = yield* pendingKeychainSecretSources(locations)
    const names = yield* Effect.forEach(pending, (source) =>
      keychainSourceNames(source).pipe(
        Effect.map((found) => found.map((name) => `${source.kind}:${name}`)),
        Effect.catch(() => Effect.succeed([`${source.kind}:${source.path}`])),
      ),
    )
    return names.flat()
  })

/** Logs them once the Host listens; the desktop app moves them when it next attaches. */
export async function logKeychainSecretsAwaitingMove() {
  try {
    const names = await Effect.runPromise(
      keychainSecretsAwaitingMove({
        userData: appPaths.userData(),
        sharedMcpDirectory: sharedMcpStateDirectory(),
      }).pipe(Effect.provide(NodeServices.layer)),
    )
    if (names.length === 0) return
    logger.warn(
      'Secrets an older version saved in the system keychain wait for the desktop app to move them; the Host goes without them until it does',
      { names },
    )
  } catch (error) {
    logger.warn('Could not read which keychain-sealed secrets wait for the move', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
