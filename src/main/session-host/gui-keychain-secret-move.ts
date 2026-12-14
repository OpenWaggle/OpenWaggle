import * as NodeServices from '@effect/platform-node/NodeServices'
import { decodeUnknownOrThrow } from '@shared/schema'
import { hostSecretImportResultsSchema } from '@shared/schemas/host-secret-import'
import * as Effect from 'effect/Effect'
import { secureStorage } from '../desktop-shell/secure-storage'
import { appPaths } from '../host-shell/app-paths'
import { createLogger } from '../logger'
import { lazyModule } from '../utils/lazy-module'
import { requestGuiMachine } from './gui-machine-client'

const logger = createLogger('host-secrets/keychain-move')

/** Its own lane: the move waits for no other machine work, and none waits for it. */
const KEYCHAIN_MOVE_LANE = 'host-secrets:keychain-move'

/** The move reads the MCP stores' files, so it loads when the window attaches, not at startup. */
const loadMove = lazyModule(() => import('../adapters/secrets/keychain-secret-move'))
const loadMcpPaths = lazyModule(() => import('../adapters/mcp/credentials/mcp-build-state-paths'))

async function moveOnce() {
  const [{ moveKeychainSecrets }, { sharedMcpStateDirectory }] = await Promise.all([
    loadMove(),
    loadMcpPaths(),
  ])
  return Effect.runPromise(
    moveKeychainSecrets({
      locations: { userData: appPaths.userData(), sharedMcpDirectory: sharedMcpStateDirectory() },
      keychain: secureStorage,
      send: async (items) =>
        decodeUnknownOrThrow(
          hostSecretImportResultsSchema,
          await requestGuiMachine('secrets:import-sealed', KEYCHAIN_MOVE_LANE, [items]),
        ),
    }).pipe(Effect.provide(NodeServices.layer)),
  )
}

let running: Promise<void> | undefined

/**
 * Moves the Session Host's keychain-sealed secrets to it once the desktop app attaches (ADR 0084),
 * one move at a time; a move that fails is logged and runs again on the next attach.
 */
export function startKeychainSecretMove() {
  running ??= moveOnce()
    .then((outcome) => {
      if (outcome.moved.length > 0) {
        logger.info('Moved the keychain-sealed secrets to the Session Host', {
          files: outcome.moved.length,
        })
      }
    })
    .catch((error: unknown) => {
      logger.warn(
        'Could not move the keychain-sealed secrets yet; trying again on the next start',
        {
          error: error instanceof Error ? error.message : String(error),
        },
      )
    })
    .finally(() => {
      running = undefined
    })
  return running
}
