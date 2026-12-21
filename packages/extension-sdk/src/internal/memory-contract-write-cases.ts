import type { MemoryProviderScope, ReadWriteMemoryProviderDefinition } from '../memory.js'
import {
  assertContract,
  assertSameIdSet,
  assertStringEqual,
  CONTRACT_SIGNAL,
  makeContractWriteNote,
  scopeMatches,
} from './memory-contract-assertions.js'

const STEP_ONE = 1
const STEP_TWO = 2
const STEP_THREE = 3
const STEP_FOUR = 4

export async function verifySaveListAndReplace(
  provider: ReadWriteMemoryProviderDefinition,
  scope: MemoryProviderScope,
) {
  const first = makeContractWriteNote({
    id: 'ow_contract_1',
    text: 'Prefer concise commit messages',
    details: 'Initial details that must disappear after full replace',
    load: 'always',
    step: STEP_ONE,
  })
  const firstSaved = await provider.save({ scope, note: first, signal: CONTRACT_SIGNAL })
  assertStringEqual(firstSaved.note.id, first.id, 'save receipt id')
  assertStringEqual(firstSaved.note.text, first.text, 'save receipt text')
  assertSameIdSet(firstSaved.replaced, [], 'initial save replaced')

  const alwaysList = await provider.list({ scope, load: 'always', signal: CONTRACT_SIGNAL })
  assertContract(
    alwaysList.notes.some((note) => note.id === first.id),
    'list(load: always) must include newly saved always-loaded note.',
  )
  const onDemandList = await provider.list({ scope, load: 'on-demand', signal: CONTRACT_SIGNAL })
  assertContract(
    !onDemandList.notes.some((note) => note.id === first.id),
    'list(load: on-demand) must exclude always-loaded note.',
  )

  const updated = makeContractWriteNote({
    id: first.id,
    text: 'Prefer short Conventional Commit subjects',
    load: 'on-demand',
    step: STEP_TWO,
  })
  await provider.save({ scope, note: updated, signal: CONTRACT_SIGNAL })
  const afterReplace = await provider.list({ scope, signal: CONTRACT_SIGNAL })
  const matches = afterReplace.notes.filter((note) => note.id === first.id)
  assertContract(
    matches.length === 1,
    'saving an existing ID must replace in place, not duplicate.',
  )
  const [replacedNote] = matches
  assertContract(replacedNote !== undefined, 'replaced note must be returned by list.')
  assertStringEqual(replacedNote.text, updated.text, 'full-replaced text')
  assertContract(
    replacedNote.details === undefined,
    'full replace on existing ID must clear omitted optional fields such as details.',
  )
  assertContract(
    (replacedNote.load ?? 'on-demand') === 'on-demand',
    'full replace must update load kind to on-demand.',
  )

  const second = makeContractWriteNote({
    id: 'ow_contract_2',
    text: 'Keep changelog entries grouped by release',
    step: STEP_THREE,
  })
  await provider.save({ scope, note: second, signal: CONTRACT_SIGNAL })

  const merged = makeContractWriteNote({
    id: 'ow_contract_3',
    text: 'Merged commit and changelog convention',
    step: STEP_FOUR,
  })
  const mergeReceipt = await provider.save({
    signal: CONTRACT_SIGNAL,
    scope,
    note: merged,
    replaces: [first.id, second.id, 'ow_contract_nonexistent'],
  })
  assertSameIdSet(mergeReceipt.replaced, [first.id, second.id], 'atomic replaces receipt')

  const finalIds = (await provider.list({ scope, signal: CONTRACT_SIGNAL })).notes.map(
    (note) => note.id,
  )
  assertContract(finalIds.includes(merged.id), 'merged note must be listed after replaces save.')
  assertContract(
    !finalIds.includes(first.id) && !finalIds.includes(second.id),
    'replaced notes must be removed from list.',
  )
}

export async function verifyDeleteRemovesFromListAndSearch(
  provider: ReadWriteMemoryProviderDefinition,
  scope: MemoryProviderScope,
) {
  const first = makeContractWriteNote({
    id: 'ow_contract_del_1',
    text: 'zephyr_contract_alpha deployment target',
    step: STEP_ONE,
  })
  const second = makeContractWriteNote({
    id: 'ow_contract_del_2',
    text: 'cobalt_contract_beta review checklist',
    step: STEP_TWO,
  })
  await provider.save({ scope, note: first, signal: CONTRACT_SIGNAL })
  await provider.save({ scope, note: second, signal: CONTRACT_SIGNAL })

  const beforeSearch = await provider.search({
    scope,
    query: 'zephyr_contract_alpha',
    signal: CONTRACT_SIGNAL,
  })
  assertContract(
    beforeSearch.results.some((entry) => entry.note.id === first.id),
    'search must find saved note before delete.',
  )

  const deleted = await provider.delete({
    scope,
    ids: [first.id, 'ow_contract_missing_delete'],
    signal: CONTRACT_SIGNAL,
  })
  assertSameIdSet(deleted.deleted, [first.id], 'delete receipt omits missing IDs')

  const remaining = await provider.list({ scope, signal: CONTRACT_SIGNAL })
  assertContract(
    !remaining.notes.some((note) => note.id === first.id),
    'deleted note still listed.',
  )
  assertContract(
    remaining.notes.some((note) => note.id === second.id),
    'other note disappeared.',
  )

  const afterDeletedSearch = await provider.search({
    scope,
    query: 'zephyr_contract_alpha',
    signal: CONTRACT_SIGNAL,
  })
  assertContract(
    !afterDeletedSearch.results.some((entry) => entry.note.id === first.id),
    'deleted note still returned by search.',
  )
  const keptSearch = await provider.search({
    scope,
    query: 'cobalt_contract_beta',
    signal: CONTRACT_SIGNAL,
  })
  assertContract(
    keptSearch.results.some((entry) => entry.note.id === second.id),
    'non-deleted note missing from search.',
  )
}

export async function verifySourceSessionQuery(
  provider: ReadWriteMemoryProviderDefinition,
  scope: MemoryProviderScope,
) {
  const noteA = makeContractWriteNote({
    id: 'ow_contract_src_a',
    text: 'Saved during alpha session',
    sourceSessionId: 'session-contract-alpha',
    step: STEP_ONE,
  })
  const noteB = makeContractWriteNote({
    id: 'ow_contract_src_b',
    text: 'Saved during beta session',
    sourceSessionId: 'session-contract-beta',
    step: STEP_TWO,
  })
  const noteC = makeContractWriteNote({
    id: 'ow_contract_src_none',
    text: 'Saved directly in Settings',
    step: STEP_THREE,
  })
  await provider.save({ scope, note: noteA, signal: CONTRACT_SIGNAL })
  await provider.save({ scope, note: noteB, signal: CONTRACT_SIGNAL })
  await provider.save({ scope, note: noteC, signal: CONTRACT_SIGNAL })

  const listed = await provider.list({ scope, signal: CONTRACT_SIGNAL })
  const listedA = listed.notes.find((note) => note.id === noteA.id)
  const listedC = listed.notes.find((note) => note.id === noteC.id)
  assertStringEqual(listedA?.sourceSessionId, 'session-contract-alpha', 'preserved sourceSessionId')
  assertContract(
    listedC?.sourceSessionId === undefined,
    'note without sourceSessionId must omit it.',
  )

  if (provider.listBySourceSession) {
    const found = await provider.listBySourceSession({
      sourceSessionId: 'session-contract-alpha',
      signal: CONTRACT_SIGNAL,
    })
    assertSameIdSet(
      found.notes.map((entry) => entry.note.id),
      [noteA.id],
      'listBySourceSession matches only requested session',
    )
    const [firstEntry] = found.notes
    assertContract(
      firstEntry !== undefined && scopeMatches(firstEntry.scope, scope),
      'listBySourceSession must return the matching scope.',
    )
    const missing = await provider.listBySourceSession({
      sourceSessionId: 'session-contract-none',
      signal: CONTRACT_SIGNAL,
    })
    assertSameIdSet(
      missing.notes.map((entry) => entry.note.id),
      [],
      'listBySourceSession for unknown session',
    )
    return
  }

  const fallbackMatches = listed.notes.filter(
    (note) => note.sourceSessionId === 'session-contract-alpha',
  )
  assertSameIdSet(
    fallbackMatches.map((note) => note.id),
    [noteA.id],
    'list fallback for sourceSessionId',
  )
}

export async function verifyScopeIsolation(
  provider: ReadWriteMemoryProviderDefinition,
  projectPaths: readonly [string, string],
) {
  const scopes: MemoryProviderScope[] = []
  if (provider.scopes.includes('personal')) scopes.push({ kind: 'personal' })
  if (provider.scopes.includes('project')) {
    scopes.push(
      { kind: 'project', projectPath: projectPaths[0] },
      { kind: 'project', projectPath: projectPaths[1] },
    )
  }

  const savedByScope = scopes.map((scope, index) => ({
    scope,
    token: `scope_isolation_token_${index}`,
    note: makeContractWriteNote({
      id: `ow_contract_scope_${index}`,
      text: `Scoped note scope_isolation_token_${index}`,
      step: index + STEP_ONE,
    }),
  }))

  for (const entry of savedByScope) {
    await provider.save({ scope: entry.scope, note: entry.note, signal: CONTRACT_SIGNAL })
  }

  for (const entry of savedByScope) {
    const listed = await provider.list({ scope: entry.scope, signal: CONTRACT_SIGNAL })
    assertSameIdSet(
      listed.notes.map((note) => note.id),
      [entry.note.id],
      `scope list isolation (${entry.scope.kind})`,
    )
    for (const other of savedByScope) {
      if (other.note.id === entry.note.id) continue
      const leaked = await provider.search({
        scope: entry.scope,
        query: other.token,
        signal: CONTRACT_SIGNAL,
      })
      assertContract(
        !leaked.results.some((result) => result.note.id === other.note.id),
        `search in ${entry.scope.kind} leaked note from ${other.scope.kind}.`,
      )
    }
  }
}
