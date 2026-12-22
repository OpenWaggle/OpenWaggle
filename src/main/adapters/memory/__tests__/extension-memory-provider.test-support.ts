import type {
  MemoryProviderDefinition,
  MemoryProviderReadNote,
  ReadOnlyMemoryProviderDefinition,
} from '@openwaggle/extension-sdk'
import type { NoteLoadKind } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { type MemoryHostPinsShape, memoryPinSetKey } from '../../../ports/memory-providers'
import { createExtensionMemoryProvider } from '../extension-memory-provider'

export const KEY = 'ext:obsidian/vault'
export const API_KEY = ['sk-', 'proj-', 'A1b2C3d4E5f6G7h8I9j0'].join('')

export function readOnlyDefinition(
  notes: readonly MemoryProviderReadNote[],
  overrides: Partial<Pick<ReadOnlyMemoryProviderDefinition, 'list' | 'search'>> = {},
) {
  const definition: ReadOnlyMemoryProviderDefinition = {
    id: 'vault',
    name: 'Obsidian vault',
    storageKind: 'local',
    scopes: ['personal'],
    readOnly: true,
    list: (request) =>
      Promise.resolve({
        notes:
          request.load === undefined
            ? notes
            : notes.filter((note) => (note.load ?? 'on-demand') === request.load),
      }),
    search: () => Promise.resolve({ results: notes.map((note) => ({ note, passage: 'Seats' })) }),
    ...overrides,
  }
  return definition
}

export function memoryPins() {
  const pins = new Map<string, Map<string, Map<string, NoteLoadKind>>>()
  const store: MemoryHostPinsShape = {
    read: (providerKey) => Effect.succeed(pins.get(providerKey) ?? new Map()),
    write: (providerKey, scope, rawId, load) =>
      Effect.sync(() => {
        const sets = pins.get(providerKey) ?? new Map<string, Map<string, NoteLoadKind>>()
        const set = sets.get(memoryPinSetKey(scope)) ?? new Map<string, NoteLoadKind>()
        set.set(rawId, load)
        sets.set(memoryPinSetKey(scope), set)
        pins.set(providerKey, sets)
      }),
    prune: (providerKey, scope, existingRawIds) =>
      Effect.sync(() => {
        const set = pins.get(providerKey)?.get(memoryPinSetKey(scope))
        for (const rawId of [...(set?.keys() ?? [])]) {
          if (!existingRawIds.has(rawId)) set?.delete(rawId)
        }
      }),
  }
  return store
}

export function adapter(definition: MemoryProviderDefinition, hostPins?: MemoryHostPinsShape) {
  return createExtensionMemoryProvider({
    registered: {
      key: KEY,
      extensionId: 'obsidian',
      extensionName: 'Obsidian',
      providerId: definition.id,
      packageScope: 'global',
      definition,
    },
    ...(hostPins === undefined ? {} : { hostPins }),
    timeouts: { listMs: 50, searchMs: 50, writeMs: 50, statusMs: 50 },
  })
}
