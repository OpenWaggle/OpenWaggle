import Database from 'better-sqlite3'
import { isObjectValue } from '@shared/utils/object-shape'
import * as noteModule from '../../domain/memory/note'
import * as logger from '../../logger'
import * as platformFileErrors from '../../platform/platform-file-errors'
import * as platformServices from '../../platform/platform-services'
import * as memoryProviderPort from '../../ports/memory-provider'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { lazyModule } from '../../utils/lazy-module'
import * as realPathAsStored from '../filesystem/real-path-as-stored'
import * as processFileLock from '../mcp/process-file-lock'
import type { SessionEmbeddingModel } from '../multilingual-e5-session-embedding-model'
import * as platformFileAccess from '../platform-file-access'
import * as combFrontmatterEdit from './comb-frontmatter-edit'
import * as combNoteFile from './comb-note-file'
import type { MemoryVaultCode, MemoryVaultModule } from './memory-vault-module-contract'
import { MEMORY_VAULT_MODULE_FILE_NAME, type MemoryVaultPeers } from './memory-vault-module-file'
import type { VaultIndexes } from './vault-indexes'
import type { VaultOperations } from './vault-operations'
import * as vaultRows from './vault-rows'

/**
 * The main bundle's own copy of what the emitted file leaves out: better-sqlite3, so one SQLite
 * library opens every file in the process (host-sqlite-database.ts), and the modules of
 * OpenWaggle's own that hold state or bring Effect, yaml or Schema with them.
 */
const MEMORY_VAULT_PEERS: MemoryVaultPeers = {
  'better-sqlite3': Database,
  'src/main/adapters/filesystem/real-path-as-stored.ts': realPathAsStored,
  'src/main/adapters/mcp/process-file-lock.ts': processFileLock,
  'src/main/adapters/memory/comb-frontmatter-edit.ts': combFrontmatterEdit,
  'src/main/adapters/memory/comb-note-file.ts': combNoteFile,
  'src/main/adapters/memory/vault-rows.ts': vaultRows,
  'src/main/adapters/platform-file-access.ts': platformFileAccess,
  'src/main/domain/memory/note.ts': noteModule,
  'src/main/logger.ts': logger,
  'src/main/platform/platform-file-errors.ts': platformFileErrors,
  'src/main/platform/platform-services.ts': platformServices,
  'src/main/ports/memory-provider.ts': memoryProviderPort,
}

function isMemoryVaultModule(value: unknown): value is MemoryVaultModule {
  return (
    isObjectValue(value) &&
    'loadMemoryVault' in value &&
    typeof value.loadMemoryVault === 'function'
  )
}

/**
 * Loads the emitted Vault provider module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), and hands it the peers.
 */
export async function loadMemoryVaultModule(
  file: string = platformServices.platformPath().join(__dirname, MEMORY_VAULT_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'Vault provider module', is: isMemoryVaultModule },
    runtime,
  )
  return loaded.loadMemoryVault(MEMORY_VAULT_PEERS)
}

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * The Vault provider's code, for the first Memory operation that finds the vault chosen. A built
 * app keeps it in a file of its own beside the main bundle, so no process reads or compiles it at
 * startup (memory-vault-module-file.ts); the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the
 * import below, and with it the code, from the main bundle. Anything else that runs this source,
 * such as a test, imports the module the file is built from.
 */
export const loadMemoryVaultCode = lazyModule<MemoryVaultCode>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('./memory-vault-code')
    : loadMemoryVaultModule(),
)

export interface LazyVaultOperationsOptions {
  /** Where the index files live: OpenWaggle's data, never the vault. */
  readonly folder: string
  readonly model?: SessionEmbeddingModel
  readonly load?: () => Promise<MemoryVaultCode>
}

interface OpenedVault {
  readonly indexes: VaultIndexes
  readonly operations: VaultOperations
}

/**
 * The Vault provider's operations, its code loaded and its indexes opened on the first call; a
 * failed load is tried again on the next. `close` closes the indexes if they were opened.
 */
export function lazyVaultOperations(options: LazyVaultOperationsOptions) {
  let opened: Promise<OpenedVault> | null = null
  const open = async () => {
    const code = await (options.load ?? loadMemoryVaultCode)()
    const indexes = code.createVaultIndexes({
      folder: options.folder,
      ...(options.model ? { model: options.model } : {}),
    })
    const vault: OpenedVault = { indexes, operations: code.createVaultOperations({ indexes }) }
    return vault
  }
  return {
    operations: async () => {
      opened ??= open().catch((error: unknown) => {
        opened = null
        throw error
      })
      return (await opened).operations
    },
    close: async () => {
      const vault = await opened?.catch(() => null)
      vault?.indexes.close()
    },
  }
}
