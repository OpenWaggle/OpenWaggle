/**
 * The Vault provider's indexes, one SQLite file per vault in OpenWaggle's data folder (#622
 * decision 24), named by a hash of the vault's real path. Each opens on first use and stays open;
 * operations on one vault run one at a time, so a walk never races a write. Beside each index is
 * the vault's write lock, which every Session Host takes before it changes the vault, and the
 * backup of a user's page while a pin rewrites it: in the data folder, so OpenWaggle writes nothing
 * in the vault outside the agent's folder (ADR 0090). After
 * each operation the meaning index catches up in the background (`vault-meaning.ts`).
 */
import { withFileSystem } from '../../platform/platform-file-errors'
import { platformPath } from '../../platform/platform-services'
import type { SessionEmbeddingModel } from '../multilingual-e5-session-embedding-model'
import { sha256 } from '../platform/hashing'
import { VaultIndex } from './vault-index'
import { createVaultMeaning, type VaultMeaning } from './vault-meaning'

const INDEX_NAME_HASH_LENGTH = 16

export interface VaultIndexesOptions {
  /** Where the index files live: OpenWaggle's data, never the vault. */
  readonly folder: string
  /** The meaning model; without it search is word search only. */
  readonly model?: SessionEmbeddingModel
}

/** The files beside a vault's index that its writes use, in OpenWaggle's data folder. */
export interface VaultDataFiles {
  /** The file the vault's write lock is taken on (proper-lockfile adds `.lock` to it). */
  readonly writeLock: string
  /** A user's page as it was while a pin rewrites it in place, until a write settles it. */
  readonly pageBackup: string
}

interface OpenIndex {
  readonly index: VaultIndex
  readonly files: VaultDataFiles
  readonly meaning: VaultMeaning | null
  turn: Promise<unknown>
}

export interface VaultIndexes {
  /** Runs `run` with the vault's index once the operations before it on that vault finished. */
  readonly exclusive: <T>(
    root: string,
    run: (index: VaultIndex, meaning: VaultMeaning | null, files: VaultDataFiles) => Promise<T>,
  ) => Promise<T>
  /** Resolves when no meaning indexing runs in the background. */
  readonly settled: () => Promise<void>
  readonly close: () => void
}

export function createVaultIndexes(options: VaultIndexesOptions) {
  const open = new Map<string, OpenIndex>()

  async function opened(root: string) {
    const existing = open.get(root)
    if (existing) return existing
    await withFileSystem((fs) => fs.makeDirectory(options.folder, { recursive: true }))
    const again = open.get(root)
    if (again) return again
    const name = sha256(root, 'hex').slice(0, INDEX_NAME_HASH_LENGTH)
    const index = new VaultIndex(platformPath().join(options.folder, `${name}.sqlite`))
    const entry: OpenIndex = {
      index,
      files: {
        writeLock: platformPath().join(options.folder, `${name}.write`),
        pageBackup: platformPath().join(options.folder, `${name}.page-backup`),
      },
      meaning: options.model ? createVaultMeaning(index.db, options.model) : null,
      turn: Promise.resolve(),
    }
    open.set(root, entry)
    return entry
  }

  const indexes: VaultIndexes = {
    exclusive: async (root, run) => {
      const entry = await opened(root)
      const result = entry.turn.then(
        () => run(entry.index, entry.meaning, entry.files),
        () => run(entry.index, entry.meaning, entry.files),
      )
      entry.turn = result.catch(() => undefined)
      try {
        return await result
      } finally {
        entry.meaning?.catchUp()
      }
    },
    settled: async () => {
      await Promise.all(
        [...open.values()].map((entry) => entry.meaning?.settled() ?? Promise.resolve()),
      )
    },
    close: () => {
      for (const entry of open.values()) {
        entry.meaning?.stop()
        entry.index.close()
      }
      open.clear()
    },
  }
  return indexes
}
