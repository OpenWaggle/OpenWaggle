import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import { KEYCHAIN_SEALED_FILE_NAMES } from './host-sealed-files'
import {
  type KeychainSecretLocations,
  MCP_DIRECTORY_NAME,
  readKeychainSecretMoveRecord,
} from './keychain-secret-sources'

/**
 * The web search keys and MCP secrets an older version sealed with the system keychain that the
 * desktop app's move could not open (ADR 0090), from its record in `userData`. Settings asks for
 * each again. Only this build's own stores count: what the store every build shared could not
 * open belongs to another build, and the move records nothing for it.
 */
export const unopenedKeychainSecrets = (locations: KeychainSecretLocations) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const { userData } = locations
    const record = yield* readKeychainSecretMoveRecord(locations)
    const unopened = (file: string) => record.moved[file]?.unopened ?? []
    return {
      webSearchKeys: unopened(path.join(userData, KEYCHAIN_SEALED_FILE_NAMES.webSearchKeys)),
      mcpSecrets: unopened(
        path.join(userData, MCP_DIRECTORY_NAME, KEYCHAIN_SEALED_FILE_NAMES.mcpVault),
      ),
    }
  })
