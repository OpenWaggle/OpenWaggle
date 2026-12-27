import type { MemoryProviderDefinition, MemoryProviderScope } from '../memory.js'
import {
  assertArray,
  assertContract,
  assertStringEqual,
  assertValidReadNote,
  assertValidStatus,
  CONTRACT_SIGNAL,
  defaultSearchToken,
  makeContractWriteNote,
  primaryScopeFor,
} from './memory-contract-assertions.js'
import {
  type MemoryProviderRefusedWriteCase,
  verifyRefusedWrite,
} from './memory-contract-refusal.js'
import {
  verifyDeleteRemovesFromListAndSearch,
  verifySaveListAndReplace,
  verifyScopeIsolation,
  verifySourceSessionQuery,
} from './memory-contract-write-cases.js'

export type { MemoryProviderRefusedWriteCase } from './memory-contract-refusal.js'

const DEFAULT_PROJECT_PATHS = [
  '/contract-test/project-alpha',
  '/contract-test/project-beta',
] as const
const STEP_ONE = 1
const STEP_TWO = 2
const STEP_THREE = 3

/**
 * Framework-agnostic test runner hooks. Works directly with Vitest (`{ describe, it }`),
 * `bun:test` (`{ describe, test }`), and `node:test` (`{ describe, it }`).
 */
export type MemoryProviderContractTestRunner =
  | {
      readonly describe: (name: string, fn: () => void) => void
      readonly test: (name: string, fn: () => void | Promise<void>) => void
    }
  | {
      readonly describe: (name: string, fn: () => void) => void
      readonly it: (name: string, fn: () => void | Promise<void>) => void
    }

export interface MemoryProviderContractTestContext {
  readonly provider: MemoryProviderDefinition
  /** Optional teardown called after each contract case finishes. */
  readonly cleanup?: () => void | Promise<void>
}

export interface RunMemoryProviderContractTestsOptions {
  /** Suite title shown by the test runner. Defaults to `'Memory provider contract'`. */
  readonly name?: string
  /** Test framework hooks (`describe` plus `test` or `it`). */
  readonly runner: MemoryProviderContractTestRunner
  /** Create a fresh, isolated provider instance for each contract test case. */
  readonly createProvider: () =>
    | MemoryProviderDefinition
    | MemoryProviderContractTestContext
    | Promise<MemoryProviderDefinition | MemoryProviderContractTestContext>
  /** Set `true` when testing a read-only provider so write-only cases are omitted cleanly. */
  readonly readOnly?: boolean
  /** Two distinct project paths used when the provider supports the `'project'` scope. */
  readonly projectPaths?: readonly [string, string]
  /** Search query expected to match at least one seeded note on a read-only provider. */
  readonly readOnlySearchQuery?: string
  /**
   * Writes this provider refuses, one test each: the write must reject with a
   * `MemoryProviderRefusedError` whose reason OpenWaggle can show whole, and change no note.
   */
  readonly refusedWrites?: readonly MemoryProviderRefusedWriteCase[]
}

function isContextWrapper(
  value: MemoryProviderDefinition | MemoryProviderContractTestContext,
): value is MemoryProviderContractTestContext {
  return 'provider' in value
}

async function withProvider(
  createProvider: RunMemoryProviderContractTestsOptions['createProvider'],
  body: (provider: MemoryProviderDefinition) => Promise<void>,
) {
  const created = await createProvider()
  const context = isContextWrapper(created) ? created : { provider: created }
  try {
    await body(context.provider)
  } finally {
    await context.cleanup?.()
  }
}

async function verifyMultilingual(provider: MemoryProviderDefinition, scope: MemoryProviderScope) {
  if (provider.readOnly) {
    const listed = await provider.list({ scope, signal: CONTRACT_SIGNAL })
    for (const note of listed.notes) assertValidReadNote(note, 'read-only multilingual list')
    const searched = await provider.search({
      scope,
      query: '日本語 café 🚀',
      signal: CONTRACT_SIGNAL,
    })
    assertArray(searched.results, 'multilingual search must return results array.')
    return
  }

  const samples = [
    makeContractWriteNote({
      id: 'ow_contract_i18n_ja',
      text: '日本語のメモリ設計 — プロジェクト設定',
      details: '漢字とかなの保存確認',
      step: STEP_ONE,
    }),
    makeContractWriteNote({
      id: 'ow_contract_i18n_es',
      text: 'El café con leche y résumé de mañana',
      details: 'Acentos y eñe preservados 🚀',
      step: STEP_TWO,
    }),
    makeContractWriteNote({
      id: 'ow_contract_i18n_cyrl',
      text: 'Привет мир — заметка для поиска',
      step: STEP_THREE,
    }),
  ]

  for (const note of samples) {
    await provider.save({ scope, note, signal: CONTRACT_SIGNAL })
  }

  const listed = await provider.list({ scope, signal: CONTRACT_SIGNAL })
  const listedById = new Map(listed.notes.map((note) => [note.id, note]))
  for (const expected of samples) {
    const found = listedById.get(expected.id)
    assertContract(found !== undefined, `multilingual note "${expected.id}" missing from list.`)
    assertStringEqual(found.text, expected.text, `multilingual text (${expected.id})`)
    if (expected.details !== undefined) {
      assertStringEqual(found.details, expected.details, `multilingual details (${expected.id})`)
    }
  }

  const spanishSearch = await provider.search({ scope, query: 'café', signal: CONTRACT_SIGNAL })
  assertContract(
    spanishSearch.results.some((entry) => entry.note.id === 'ow_contract_i18n_es'),
    'search must find accented UTF-8 term "café".',
  )
  const japaneseSearch = await provider.search({ scope, query: '日本語', signal: CONTRACT_SIGNAL })
  assertContract(
    japaneseSearch.results.some((entry) => entry.note.id === 'ow_contract_i18n_ja'),
    'search must find CJK term "日本語".',
  )
}

async function verifyReadAndOptionalHooks(
  provider: MemoryProviderDefinition,
  scope: MemoryProviderScope,
  readOnlySearchQuery: string | undefined,
) {
  assertContract(provider.id.trim().length > 0, 'provider.id must be non-empty.')
  assertContract(provider.name.trim().length > 0, 'provider.name must be non-empty.')
  assertContract(provider.scopes.length > 0, 'provider.scopes must declare at least one scope.')

  if (provider.getStatus) {
    assertValidStatus(await provider.getStatus())
  }

  let targetNoteId: string | undefined
  if (!provider.readOnly) {
    const seeded = makeContractWriteNote({
      id: 'ow_contract_status_seed',
      text: 'Seeded note for read and setLoad contract verification',
      step: STEP_ONE,
    })
    await provider.save({ scope, note: seeded, signal: CONTRACT_SIGNAL })
    targetNoteId = seeded.id
  }

  const listed = await provider.list({ scope, signal: CONTRACT_SIGNAL })
  assertArray(listed.notes, 'list() must return { notes: [...] }.')
  for (const note of listed.notes) assertValidReadNote(note, 'list()')

  const firstNote = listed.notes[0]
  targetNoteId ??= firstNote?.id
  const query =
    readOnlySearchQuery ?? (firstNote !== undefined ? defaultSearchToken(firstNote.text) : 'memory')
  const searched = await provider.search({ scope, query, signal: CONTRACT_SIGNAL })
  assertArray(searched.results, 'search() must return { results: [...] }.')
  for (const result of searched.results) {
    assertValidReadNote(result.note, 'search()')
    if (result.score !== undefined) {
      assertContract(Number.isFinite(result.score), 'search result score must be a finite number.')
    }
    if (result.passage !== undefined) {
      assertContract(typeof result.passage === 'string', 'search result passage must be a string.')
    }
  }

  if (provider.setLoad && targetNoteId !== undefined) {
    await provider.setLoad({ scope, id: targetNoteId, load: 'always', signal: CONTRACT_SIGNAL })
    const pinned = await provider.list({ scope, load: 'always', signal: CONTRACT_SIGNAL })
    assertContract(
      pinned.notes.some((note) => note.id === targetNoteId),
      'setLoad(always) must make the note appear in list(load: always).',
    )
    await provider.setLoad({ scope, id: targetNoteId, load: 'on-demand', signal: CONTRACT_SIGNAL })
    const unpinned = await provider.list({ scope, load: 'always', signal: CONTRACT_SIGNAL })
    assertContract(
      !unpinned.notes.some((note) => note.id === targetNoteId),
      'setLoad(on-demand) must remove the note from list(load: always).',
    )
  }
}

/**
 * Registers the OpenWaggle Memory provider contract test suite against any test runner
 * (Vitest, `bun:test`, or `node:test`).
 */
export function runMemoryProviderContractTests(options: RunMemoryProviderContractTestsOptions) {
  const suiteName = options.name ?? 'Memory provider contract'
  const projectPaths = options.projectPaths ?? DEFAULT_PROJECT_PATHS
  const runCase = 'test' in options.runner ? options.runner.test : options.runner.it

  options.runner.describe(suiteName, () => {
    if (options.readOnly !== true) {
      runCase('saves, lists, full-replaces by ID, and atomically removes replaced notes', () =>
        withProvider(options.createProvider, async (provider) => {
          if (provider.readOnly) return
          await verifySaveListAndReplace(provider, primaryScopeFor(provider, projectPaths))
        }),
      )

      runCase('deletes notes from both list and search', () =>
        withProvider(options.createProvider, async (provider) => {
          if (provider.readOnly) return
          await verifyDeleteRemovesFromListAndSearch(
            provider,
            primaryScopeFor(provider, projectPaths),
          )
        }),
      )

      runCase('preserves sourceSessionId and supports listBySourceSession or list fallback', () =>
        withProvider(options.createProvider, async (provider) => {
          if (provider.readOnly) return
          await verifySourceSessionQuery(provider, primaryScopeFor(provider, projectPaths))
        }),
      )

      runCase('isolates Personal and Project scopes when both are declared', () =>
        withProvider(options.createProvider, async (provider) => {
          if (provider.readOnly) return
          await verifyScopeIsolation(provider, projectPaths)
        }),
      )
    }

    runCase('round-trips and searches non-ASCII and multilingual notes cleanly', () =>
      withProvider(options.createProvider, async (provider) => {
        await verifyMultilingual(provider, primaryScopeFor(provider, projectPaths))
      }),
    )

    runCase('satisfies read-only metadata, list, search, and optional setLoad / getStatus', () =>
      withProvider(options.createProvider, async (provider) => {
        await verifyReadAndOptionalHooks(
          provider,
          primaryScopeFor(provider, projectPaths),
          options.readOnlySearchQuery,
        )
      }),
    )

    for (const refused of options.refusedWrites ?? []) {
      runCase(`refuses ${refused.name} with a reason, and changes no note`, () =>
        withProvider(options.createProvider, (provider) =>
          verifyRefusedWrite(provider, primaryScopeFor(provider, projectPaths), refused),
        ),
      )
    }
  })
}
