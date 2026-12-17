/**
 * The Vault provider (ADR 0090, #622 decision 24): Notes over the user's own Obsidian vault. This
 * is the part the main bundle keeps: it reads the vault settings at each operation and runs the
 * operation in the Vault provider's code (vault-operations.ts), which a built app loads from a file
 * of its own on the first operation (memory-vault-module-file.ts), so no process that never uses a
 * vault reads it. A vault that is not chosen, missing or unreadable makes every operation fail as
 * `unavailable`; the vault is never created.
 */
import type { MemoryVaultSettings } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { isNoteId } from '../../domain/memory/note'
import { MemoryProviderError, type MemoryProviderShape } from '../../ports/memory-provider'
import type { VaultOperations } from './vault-operations'

export interface VaultMemoryProviderOptions {
  /** The vault settings, read at each operation. */
  readonly settings: () => Effect.Effect<MemoryVaultSettings, MemoryProviderError>
  /** The Vault provider's code, loaded on the first operation. */
  readonly operations: () => Promise<VaultOperations>
}

function failure(action: string) {
  return (cause: unknown) =>
    cause instanceof MemoryProviderError
      ? cause
      : new MemoryProviderError('unavailable', `The vault could not ${action}.`, { cause })
}

export function createVaultMemoryProvider(options: VaultMemoryProviderOptions) {
  function inVault<T>(
    action: string,
    run: (operations: VaultOperations, settings: MemoryVaultSettings) => Promise<T>,
  ) {
    return options.settings().pipe(
      Effect.flatMap((settings) =>
        Effect.tryPromise({
          try: async () => run(await options.operations(), settings),
          catch: failure(action),
        }),
      ),
    )
  }

  const provider: MemoryProviderShape = {
    kind: 'vault',
    save: (request) => {
      const { note } = request
      if (!isNoteId(note.id) && note.readOnly !== true) {
        return Effect.fail(
          new MemoryProviderError('invalid', `Invalid note ID ${JSON.stringify(note.id)}.`),
        )
      }
      return inVault('save a note', (operations, settings) =>
        operations.save(settings, request),
      ).pipe(Effect.map((replaced) => ({ note, replaced })))
    },
    list: (request) =>
      inVault('list notes', (operations, settings) => operations.list(settings, request)),
    search: (request) =>
      inVault('search notes', (operations, settings) => operations.search(settings, request)),
    delete: (request) =>
      inVault('delete notes', (operations, settings) => operations.delete(settings, request)),
    listBySourceSession: (request) =>
      inVault('list notes', (operations, settings) =>
        operations.listBySourceSession(settings, request),
      ),
  }
  return provider
}
