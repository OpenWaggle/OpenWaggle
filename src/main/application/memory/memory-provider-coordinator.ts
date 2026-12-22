/**
 * The Memory provider every caller uses once several run together (ADR 0097): Comb and every
 * extension provider the person turned on. Lists, searches and lists by source Session ask every
 * provider that keeps the set at once and merge the answers, each note attributed to its provider;
 * one that fails or is too slow is left out with a diagnostic (`skipped`, and the log), so it never
 * holds up a Run. Only when every provider fails does the operation fail, as Comb alone did. Writes
 * route by note ID or go to the write destination (`memory-provider-writes.ts`).
 *
 * `kind` is the write destination's, read as a getter, so wrap this provider only in ways that
 * keep the object (`withSecretScrubbing` does).
 */
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { Note, NoteScope } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import type {
  ListNotesBySourceSessionRequest,
  ListNotesRequest,
  MemoryProviderError,
  MemoryProviderKind,
  MemoryProviderShape,
  NoteSearchResult,
  SearchNotesRequest,
  SkippedMemoryProvider,
} from '../../ports/memory-provider'
import {
  type CoordinatedMemoryProvider,
  type MemoryProviderDirectoryShape,
  MemorySessionProject,
} from '../../ports/memory-providers'
import {
  activeProviders,
  type MemoryProviderCoordinatorOptions,
  offeredToProject,
  registeredProviders,
  saveDestination,
} from './memory-provider-selection'
import { checkSaveTarget, deleteRouted, saveRouted, setLoadRouted } from './memory-provider-writes'

const logger = createLogger('memory')

type Answer<A> =
  | { readonly kind: 'answered'; readonly provider: CoordinatedMemoryProvider; readonly value: A }
  | {
      readonly kind: 'failed'
      readonly skipped: SkippedMemoryProvider
      readonly error: MemoryProviderError
    }

/**
 * Asks every provider at once. The answers come back in the providers' order; the failures become
 * `skipped`, unless every provider failed, which fails with the first one's error.
 */
function askAll<A>(
  providers: readonly CoordinatedMemoryProvider[],
  operation: string,
  ask: (provider: CoordinatedMemoryProvider) => Effect.Effect<A, MemoryProviderError>,
) {
  return Effect.forEach(
    providers,
    (provider) =>
      ask(provider).pipe(
        Effect.map((value) => {
          const answer: Answer<A> = { kind: 'answered', provider, value }
          return answer
        }),
        Effect.catch((error) =>
          Effect.sync(() => {
            logger.warn('A Memory provider was left out', {
              providerKey: provider.key,
              operation,
              error: error.message,
            })
            const answer: Answer<A> = {
              kind: 'failed',
              skipped: { providerKey: provider.key, name: provider.name, reason: error.message },
              error,
            }
            return answer
          }),
        ),
      ),
    { concurrency: 'unbounded' },
  ).pipe(
    Effect.flatMap((answers) => {
      const answered = answers.flatMap((answer) => (answer.kind === 'answered' ? [answer] : []))
      const failed = answers.flatMap((answer) => (answer.kind === 'failed' ? [answer] : []))
      const [first] = failed
      if (answered.length === 0 && first !== undefined) return Effect.fail(first.error)
      return Effect.succeed({ answered, skipped: failed.map((failure) => failure.skipped) })
    }),
  )
}

function attributed(provider: CoordinatedMemoryProvider, note: Note) {
  return note.providerKey === provider.key ? note : { ...note, providerKey: provider.key }
}

function withSkipped(skipped: readonly SkippedMemoryProvider[]) {
  return skipped.length === 0 ? {} : { skipped }
}

function list(options: MemoryProviderCoordinatorOptions, request: ListNotesRequest) {
  return Effect.gen(function* () {
    const active = yield* activeProviders(options, request.scope, request.providerKey)
    const { providerKey: _providerKey, ...forwarded } = request
    const { answered, skipped } = yield* askAll(active.providers, 'list', (provider) =>
      provider.provider.list(forwarded),
    )
    const notes = answered.flatMap(({ provider, value }) =>
      value.notes.map((note) => attributed(provider, note)),
    )
    return { notes, ...withSkipped([...active.skipped, ...skipped]) }
  })
}

/** One provider's results after another's, taking each provider's best first in turn. */
function interleaved(perProvider: readonly (readonly NoteSearchResult[])[]) {
  const merged: NoteSearchResult[] = []
  const longest = Math.max(0, ...perProvider.map((results) => results.length))
  for (let index = 0; index < longest; index += 1) {
    for (const results of perProvider) {
      const result = results[index]
      if (result !== undefined) merged.push(result)
    }
  }
  return merged
}

function search(options: MemoryProviderCoordinatorOptions, request: SearchNotesRequest) {
  return Effect.gen(function* () {
    const active = yield* activeProviders(options, request.scope, request.providerKey)
    const { providerKey: _providerKey, ...forwarded } = request
    const { answered, skipped } = yield* askAll(active.providers, 'search', (provider) =>
      provider.provider.search(forwarded),
    )
    const results = interleaved(
      answered.map(({ provider, value }) =>
        value.results.map((result) => ({ ...result, note: attributed(provider, result.note) })),
      ),
    )
    return {
      results: request.limit === undefined ? results : results.slice(0, request.limit),
      ...withSkipped([...active.skipped, ...skipped]),
    }
  })
}

function listBySourceSession(
  options: MemoryProviderCoordinatorOptions,
  request: ListNotesBySourceSessionRequest,
) {
  return Effect.gen(function* () {
    const active = yield* activeProviders(options, request.scope)
    const { answered } = yield* askAll(active.providers, 'list by source Session', (provider) =>
      provider.provider.listBySourceSession(request),
    )
    const notes: { readonly scope: NoteScope; readonly note: Note }[] = answered.flatMap(
      ({ provider, value }) =>
        value.notes.map(({ scope, note }) => ({ scope, note: attributed(provider, note) })),
    )
    return { notes }
  })
}

/** The coordinator and the directory over the same providers. */
export function createMemoryProviderCoordinator(options: MemoryProviderCoordinatorOptions) {
  let destinationKind: MemoryProviderKind = options.comb.provider.kind
  /**
   * A read notes the destination's kind for usage statistics. A destination that cannot be
   * resolved is no reason to fail a read: the save that needs it fails with the reason itself.
   */
  const noteDestination = saveDestination(options).pipe(
    Effect.tap((destination) =>
      Effect.sync(() => {
        destinationKind = destination.provider.kind
      }),
    ),
    Effect.catch(() => Effect.void),
  )
  /** A Run's Memory says which project it is; the providers of other projects are left out. */
  const forSession = <A, E>(
    use: (offered: MemoryProviderCoordinatorOptions) => Effect.Effect<A, E>,
  ) =>
    Effect.flatMap(Effect.serviceOption(MemorySessionProject), (session) =>
      use(Option.isSome(session) ? offeredToProject(options, session.value.projectPath) : options),
    )
  const provider: MemoryProviderShape = {
    get kind() {
      return destinationKind
    },
    list: (request) =>
      forSession((offered) => Effect.andThen(noteDestination, list(offered, request))),
    search: (request) =>
      forSession((offered) => Effect.andThen(noteDestination, search(offered, request))),
    // The save itself fails with the real reason; a destination that cannot be resolved only means
    // the kind is not noted.
    save: (request) =>
      forSession((offered) => Effect.andThen(noteDestination, saveRouted(offered, request))),
    delete: (request) => forSession((offered) => deleteRouted(offered, request)),
    listBySourceSession: (request) =>
      forSession((offered) => listBySourceSession(offered, request)),
    setLoad: (request) => forSession((offered) => setLoadRouted(offered, request)),
    checkSaveTarget: (request) => forSession((offered) => checkSaveTarget(offered, request)),
  }
  const directory: MemoryProviderDirectoryShape = {
    registered: () => Effect.sync(() => registeredProviders(options)),
    enabled: () =>
      forSession((offered) =>
        activeProviders(offered).pipe(Effect.map((active) => active.providers)),
      ),
  }
  return { provider, directory }
}
