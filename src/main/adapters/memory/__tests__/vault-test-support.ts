import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_MEMORY_VAULT_SETTINGS, type MemoryVaultSettings } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { onTestFinished } from 'vitest'
import { parse } from 'yaml'
import {
  formatNoteId,
  type Note,
  type NoteScope,
  PERSONAL_NOTES,
} from '../../../domain/memory/note'
import type { ListNotesRequest } from '../../../ports/memory-provider'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import type { SessionEmbeddingModel } from '../../multilingual-e5-session-embedding-model'
import { createVaultIndexes } from '../vault-indexes'
import { createVaultMemoryProvider } from '../vault-memory-provider'
import { createVaultOperations } from '../vault-operations'

export const NOW = Date.UTC(2026, 11, 17, 12)

let sequence = 0

const MINUTE_MS = 60_000

/** A page's header as a value. */
export function headerOf(page: string) {
  const match = /^---\n([\s\S]*?)\n?---\n/.exec(page)
  if (match?.[1] === undefined) throw new Error('The page has no header')
  const parsed: unknown = parse(match[1])
  return parsed
}

/**
 * An agent's note made at a distinct, increasing time, on a whole minute: a vault page keeps its
 * times to the minute, the precision Obsidian shows as a date and time.
 */
export function agentNote(overrides: Partial<Note> = {}) {
  sequence += 1
  const note: Note = {
    id: formatNoteId(Date.UTC(2026, 11, 17) + sequence, new Uint8Array(10).fill(sequence)),
    environmentId: 'env-home',
    text: 'Answers in Spanish.',
    load: 'always',
    sourceSessionId: 'chat-1',
    createdAt: Date.UTC(2026, 11, 17, 9) + sequence * MINUTE_MS,
    updatedAt: Date.UTC(2026, 11, 17, 9) + sequence * MINUTE_MS,
    generatedBy: 'agent',
    ...overrides,
  }
  return note
}

/** The Vault provider over a fresh vault folder, its index in a data folder beside it. */
export async function testVault(
  options: {
    readonly settings?: Partial<MemoryVaultSettings>
    readonly model?: SessionEmbeddingModel
  } = {},
) {
  const root = await temporaryTestDirectory('vault-')
  const vault = path.join(root, 'Vault')
  const dataFolder = path.join(root, 'data')
  await mkdir(vault)
  const indexes = createVaultIndexes({
    folder: dataFolder,
    ...(options.model ? { model: options.model } : {}),
  })
  onTestFinished(() => indexes.close())
  let settings: MemoryVaultSettings = {
    ...DEFAULT_MEMORY_VAULT_SETTINGS,
    folder: vault,
    ...options.settings,
  }
  const operations = createVaultOperations({ indexes, now: () => NOW })
  const provider = createVaultMemoryProvider({
    settings: () => Effect.sync(() => settings),
    operations: () => Promise.resolve(operations),
  })
  const run = Effect.runPromise
  return {
    root,
    vault,
    dataFolder,
    provider,
    indexes,
    setSettings: (next: Partial<MemoryVaultSettings>) => {
      settings = { ...settings, ...next }
    },
    /** Writes a page at a path inside the vault, folders included. */
    write: async (relative: string, content: string) => {
      const file = path.join(vault, relative)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, content)
    },
    read: (relative: string) => readFile(path.join(vault, relative), 'utf8'),
    list: async (request: Partial<ListNotesRequest> = {}) =>
      (await run(provider.list({ scope: PERSONAL_NOTES, ...request }))).notes,
    save: (note: Note, extra: { scope?: NoteScope; replaces?: readonly Note[] } = {}) =>
      run(
        provider.save({
          scope: extra.scope ?? PERSONAL_NOTES,
          note,
          ...(extra.replaces ? { replaces: extra.replaces.map((old) => old.id) } : {}),
        }),
      ),
    search: async (query: string, scope: NoteScope = PERSONAL_NOTES, limit?: number) =>
      (await run(provider.search({ scope, query, ...(limit === undefined ? {} : { limit }) })))
        .results,
    /** Every file under the vault, hidden ones included, by path inside it. */
    files: async () => {
      const entries = await readdir(vault, { recursive: true, withFileTypes: true })
      return entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(vault, path.join(entry.parentPath, entry.name)))
        .sort()
    },
  }
}
