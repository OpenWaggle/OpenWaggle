import {
  defineMemoryProvider,
  type MemoryProviderReadNote,
  type MemoryProviderScope,
  type MemoryProviderScopeKind,
  type MemoryProviderWriteNote,
} from '../index.js'

function scopeKey(scope: MemoryProviderScope) {
  return scope.kind === 'personal' ? 'personal' : `project:${scope.projectPath}`
}

export function createInMemoryReadWriteProvider(options: {
  readonly scopes: readonly MemoryProviderScopeKind[]
  readonly includeListBySourceSession: boolean
}) {
  const byScope = new Map<
    string,
    { scope: MemoryProviderScope; notes: Map<string, MemoryProviderWriteNote> }
  >()
  const bucketFor = (scope: MemoryProviderScope) => {
    const key = scopeKey(scope)
    let bucket = byScope.get(key)
    if (!bucket) {
      bucket = { scope, notes: new Map() }
      byScope.set(key, bucket)
    }
    return bucket
  }

  const base = {
    id: 'test-in-memory',
    name: 'Test In-Memory Provider',
    storageKind: 'local' as const,
    scopes: options.scopes,
    async list(request: {
      readonly scope: MemoryProviderScope
      readonly load?: 'always' | 'on-demand'
    }) {
      const bucket = byScope.get(scopeKey(request.scope))
      const notes = [...(bucket?.notes.values() ?? [])].filter(
        (note) => request.load === undefined || note.load === request.load,
      )
      return { notes }
    },
    async search(request: {
      readonly scope: MemoryProviderScope
      readonly query: string
      readonly limit?: number
    }) {
      const bucket = byScope.get(scopeKey(request.scope))
      const needle = request.query.toLowerCase()
      const results = [...(bucket?.notes.values() ?? [])]
        .filter(
          (note) =>
            note.text.toLowerCase().includes(needle) ||
            (note.details?.toLowerCase().includes(needle) ?? false),
        )
        .slice(0, request.limit ?? 50)
        .map((note) => ({ note, score: 1 }))
      return { results }
    },
    async save(request: {
      readonly scope: MemoryProviderScope
      readonly note: MemoryProviderWriteNote
      readonly replaces?: readonly string[]
    }) {
      const bucket = bucketFor(request.scope)
      const replaced: string[] = []
      for (const replacedId of request.replaces ?? []) {
        if (bucket.notes.delete(replacedId)) {
          replaced.push(replacedId)
        }
      }
      bucket.notes.set(request.note.id, request.note)
      return { note: request.note, replaced }
    },
    async delete(request: {
      readonly scope: MemoryProviderScope
      readonly ids: readonly string[]
    }) {
      const bucket = byScope.get(scopeKey(request.scope))
      const deleted: string[] = []
      if (bucket) {
        for (const id of request.ids) {
          if (bucket.notes.delete(id)) deleted.push(id)
        }
      }
      return { deleted }
    },
    async getStatus() {
      return { state: 'ready' as const }
    },
  }

  if (!options.includeListBySourceSession) {
    return defineMemoryProvider(base)
  }

  return defineMemoryProvider({
    ...base,
    async listBySourceSession(request) {
      const matches: { scope: MemoryProviderScope; note: MemoryProviderReadNote }[] = []
      for (const bucket of byScope.values()) {
        if (request.scope && scopeKey(bucket.scope) !== scopeKey(request.scope)) continue
        for (const note of bucket.notes.values()) {
          if (note.sourceSessionId === request.sourceSessionId) {
            matches.push({ scope: bucket.scope, note })
          }
        }
      }
      return { notes: matches }
    },
  })
}

export function createInMemoryReadOnlyProvider() {
  const notes = new Map<string, MemoryProviderReadNote>([
    [
      'vault/architecture.md',
      {
        id: 'vault/architecture.md',
        text: 'Hexagonal architecture keeps domain logic independent of adapters',
        load: 'on-demand',
        readOnly: true,
        folder: 'Engineering',
        openUrl: 'obsidian://open?vault=Work&file=architecture.md',
      },
    ],
  ])

  return defineMemoryProvider({
    id: 'test-vault',
    name: 'Test Vault',
    description: 'Read-only fixture vault',
    storageKind: 'local',
    scopes: ['personal'],
    readOnly: true,
    async list(request) {
      return {
        notes: [...notes.values()].filter(
          (note) => request.load === undefined || (note.load ?? 'on-demand') === request.load,
        ),
      }
    },
    async search(request) {
      const needle = request.query.toLowerCase()
      return {
        results: [...notes.values()]
          .filter((note) => note.text.toLowerCase().includes(needle))
          .map((note) => ({ note, score: 0.9, passage: note.text })),
      }
    },
    async setLoad(request) {
      const existing = notes.get(request.id)
      if (existing) {
        notes.set(request.id, { ...existing, load: request.load })
      }
    },
    async getStatus() {
      return { state: 'ready' }
    },
  })
}
