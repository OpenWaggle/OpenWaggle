import { formatErrorMessage } from '@shared/utils/node-error'
import { Effect, Layer } from 'effect'
import { SessionProjectionRepositoryError } from '../errors'
import { createLogger } from '../logger'
import {
  type PersistSessionSnapshotInput,
  SessionRepository,
  type SessionRepositoryShape,
} from '../ports/session-repository'
import {
  SessionTranscriptRepair,
  type SessionTranscriptRepairShape,
} from '../ports/session-transcript-repair'

const logger = createLogger('session-repository')

async function loadSessionRepositoryStores() {
  // Independent dynamic imports — load them concurrently.
  const [store, sessionDetailStore, { withSessionLock }] = await Promise.all([
    import('../store/sessions'),
    import('../store/session-details'),
    import('../store/session-lock'),
  ])

  return { store, sessionDetailStore, withSessionLock }
}

type SessionRepositoryStores = Awaited<ReturnType<typeof loadSessionRepositoryStores>> & {
  readonly transcriptRepair: SessionTranscriptRepairShape
}

function repositoryOperation<T>(operation: string, task: () => Promise<T>) {
  return Effect.tryPromise({
    try: task,
    catch: (cause) => new SessionProjectionRepositoryError({ operation, cause }),
  })
}

function createSessionReadMethods(deps: SessionRepositoryStores) {
  return {
    list: (limit) => repositoryOperation('listSessions', () => deps.store.listSessions(limit)),
    listCatalogPage: (archived, limit, cursor, pendingRequests) =>
      repositoryOperation('listSessionCatalogPage', () =>
        deps.store.listSessionCatalogPage(archived, limit, cursor, pendingRequests),
      ),
    listProjectPage: (limit, cursor, search, matchingDisplayNamePaths) =>
      repositoryOperation('listSessionProjectPage', () =>
        deps.store.listSessionProjectPage(limit, cursor, search, matchingDisplayNamePaths),
      ),
    listProjectUse: (since) =>
      repositoryOperation('listProjectUse', () => deps.store.listProjectUse(since)),
    hasActiveProjectPath: (paths) =>
      repositoryOperation('hasActiveSessionProjectPath', () =>
        deps.store.hasActiveSessionProjectPath(paths),
      ),
    listByIds: (sessionIds, pendingRequests) =>
      repositoryOperation('listSessionsByIds', () =>
        deps.store.listSessionsByIds(sessionIds, pendingRequests),
      ),
    listHiveCatalogPage: (sessionId, limit, cursor) =>
      repositoryOperation('listHiveSessionCatalogPage', () =>
        deps.store.listHiveSessionCatalogPage(sessionId, limit, cursor),
      ),
    listHiveTreeCatalogPage: (sessionId, limit, cursor, pendingRequests) =>
      repositoryOperation('listHiveTreeSessionCatalogPage', () =>
        deps.store.listHiveTreeSessionCatalogPage(sessionId, limit, cursor, pendingRequests),
      ),
    listArchivedBranchCatalogPage: (limit, cursor) =>
      repositoryOperation('listArchivedSessionBranchCatalogPage', () =>
        deps.store.listArchivedSessionBranchCatalogPage(limit, cursor),
      ),
    listArchivedBranches: (limit) =>
      repositoryOperation('listArchivedSessionBranches', () =>
        deps.store.listArchivedSessionBranches(limit),
      ),
    queryArchivedItems: (query) =>
      repositoryOperation('queryArchivedItems', () => deps.store.queryArchivedItems(query)),
    listArchivedItemRefs: (query) =>
      repositoryOperation('listArchivedItemRefs', () => deps.store.listArchivedItemRefs(query)),
    readArchivedItemStates: (refs) =>
      repositoryOperation('readArchivedItemStates', () => deps.store.readArchivedItemStates(refs)),
    setArchiveTimes: (entries) =>
      repositoryOperation('setArchiveTimes', () => deps.store.setArchiveTimes(entries)),
    listHiveSubtree: (sessionId) =>
      repositoryOperation('listHiveSubtree', () => deps.store.listHiveSubtree(sessionId)),
    getTree: (sessionId, read) =>
      repositoryOperation('getSessionTree', () => deps.store.getSessionTree(sessionId, read)),
    getNodeMutationRevision: (sessionId) =>
      repositoryOperation('getSessionNodeMutationRevision', () =>
        deps.store.getSessionNodeMutationRevision(sessionId),
      ),
    searchTreeNodes: (sessionId, query, after) =>
      repositoryOperation('searchSessionTreeNodes', () =>
        deps.store.searchSessionTreePage(sessionId, query, after),
      ),
    listResourceProjectionPage: (sessionId, afterCreatedOrder, limit) =>
      repositoryOperation('listSessionResourceProjectionPage', () =>
        deps.store.listSessionResourceProjectionPage(sessionId, afterCreatedOrder, limit),
      ),
    getResourceProjectionNodes: (sessionId, nodeIds) =>
      repositoryOperation('getSessionResourceProjectionNodes', () =>
        deps.store.getSessionResourceProjectionNodes(sessionId, nodeIds),
      ),
    getWorkspace: (sessionId, selection, options) =>
      repositoryOperation('getSessionWorkspace', () =>
        deps.store.getSessionWorkspace(sessionId, selection, options),
      ),
    listActiveRunsForRecovery: () =>
      repositoryOperation('listSessionActiveRunsForRecovery', () =>
        deps.store.listSessionActiveRunsForRecovery(),
      ),
  } satisfies Pick<
    SessionRepositoryShape,
    | 'list'
    | 'listCatalogPage'
    | 'listProjectPage'
    | 'hasActiveProjectPath'
    | 'listProjectUse'
    | 'listByIds'
    | 'listHiveCatalogPage'
    | 'listHiveTreeCatalogPage'
    | 'listArchivedBranchCatalogPage'
    | 'listArchivedBranches'
    | 'queryArchivedItems'
    | 'listArchivedItemRefs'
    | 'readArchivedItemStates'
    | 'setArchiveTimes'
    | 'listHiveSubtree'
    | 'getTree'
    | 'getNodeMutationRevision'
    | 'searchTreeNodes'
    | 'listResourceProjectionPage'
    | 'getResourceProjectionNodes'
    | 'getWorkspace'
    | 'listActiveRunsForRecovery'
  >
}

/**
 * Saves a snapshot, first renaming Pi entries whose ids another Session already holds.
 *
 * Such a snapshot can never be saved as it is, and every later snapshot of the Session would
 * fail the same way; see {@link SessionTranscriptRepair}. The repair runs under the Session lock,
 * after the run or operation that produced the snapshot has released its agent session. When the
 * transcript cannot be repaired, the repair failure is logged and the named conflict is rethrown.
 */
async function persistSnapshotRepairingEntryIds(
  deps: SessionRepositoryStores,
  input: PersistSessionSnapshotInput,
) {
  try {
    await deps.sessionDetailStore.persistSessionSnapshot(input)
    return
  } catch (error) {
    if (!(error instanceof deps.sessionDetailStore.SessionNodeIdConflictError)) throw error
    const repair = await Effect.runPromise(
      Effect.result(
        deps.transcriptRepair.renameForeignEntryIds(
          input,
          new Set(error.conflicts.map((conflict) => conflict.nodeId)),
        ),
      ),
    )
    if (repair._tag === 'Failure' || !repair.success) {
      logger.error('Could not rename transcript entries whose ids belong to other Sessions', {
        sessionId: input.sessionId,
        piSessionFile: input.piSessionFile,
        conflictCount: error.conflicts.length,
        conflicts: error.conflicts.slice(0, deps.sessionDetailStore.MAX_NAMED_CONFLICTS),
        ...(repair._tag === 'Failure' ? { error: formatErrorMessage(repair.failure.cause) } : {}),
      })
      throw error
    }
    const repaired = repair.success
    logger.warn('Renamed transcript entries whose ids belong to other Sessions', {
      sessionId: input.sessionId,
      piSessionFile: input.piSessionFile,
      conflictCount: error.conflicts.length,
      conflicts: error.conflicts.slice(0, deps.sessionDetailStore.MAX_NAMED_CONFLICTS),
    })
    await deps.sessionDetailStore.persistSessionSnapshot(repaired)
  }
}

function createSessionDetailMethods(deps: SessionRepositoryStores) {
  return {
    persistSnapshot: (input) =>
      repositoryOperation('persistSessionSnapshot', () =>
        deps.withSessionLock(input.sessionId, () => persistSnapshotRepairingEntryIds(deps, input)),
      ),
    updateRuntime: (input) =>
      repositoryOperation('updateSessionRuntime', () =>
        deps.sessionDetailStore.updateSessionRuntime(input),
      ),
  } satisfies Pick<SessionRepositoryShape, 'persistSnapshot' | 'updateRuntime'>
}
function createSessionBranchMethods(deps: SessionRepositoryStores) {
  return {
    renameBranch: (sessionId, branchId, name) =>
      repositoryOperation('renameSessionBranch', () =>
        deps.store.renameSessionBranch(sessionId, branchId, name),
      ),
    archiveBranch: (sessionId, branchId) =>
      repositoryOperation('archiveSessionBranch', () =>
        deps.store.archiveSessionBranch(sessionId, branchId),
      ),
    restoreBranch: (sessionId, branchId) =>
      repositoryOperation('restoreSessionBranch', () =>
        deps.store.restoreSessionBranch(sessionId, branchId),
      ),
    updateTreeUiState: (sessionId, patch) =>
      repositoryOperation('updateSessionTreeUiState', () =>
        deps.store.updateSessionTreeUiState(sessionId, patch),
      ),
  } satisfies Pick<
    SessionRepositoryShape,
    'renameBranch' | 'archiveBranch' | 'restoreBranch' | 'updateTreeUiState'
  >
}

function createActiveRunMethods(deps: SessionRepositoryStores) {
  return {
    recordActiveRun: (input) =>
      repositoryOperation('recordSessionActiveRun', () => deps.store.recordSessionActiveRun(input)),
    clearActiveRun: (input) =>
      repositoryOperation('clearSessionActiveRun', () => deps.store.clearSessionActiveRun(input)),
    clearInterruptedRuns: (input) =>
      repositoryOperation('clearInterruptedSessionRuns', () =>
        deps.store.clearInterruptedSessionRuns(input),
      ),
    markActiveRunInterrupted: (input) =>
      repositoryOperation('markSessionActiveRunInterrupted', () =>
        deps.store.markSessionActiveRunInterrupted(input),
      ),
  } satisfies Pick<
    SessionRepositoryShape,
    'recordActiveRun' | 'clearActiveRun' | 'clearInterruptedRuns' | 'markActiveRunInterrupted'
  >
}

function createSessionRepositoryShape(deps: SessionRepositoryStores) {
  return {
    ...createSessionReadMethods(deps),
    ...createSessionDetailMethods(deps),
    ...createSessionBranchMethods(deps),
    ...createActiveRunMethods(deps),
  } satisfies SessionRepositoryShape
}

export const SqliteSessionRepositoryLive = Effect.gen(function* () {
  const transcriptRepair = yield* SessionTranscriptRepair
  const stores = yield* Effect.promise(loadSessionRepositoryStores)
  const deps = { ...stores, transcriptRepair }
  return Layer.succeed(SessionRepository, SessionRepository.of(createSessionRepositoryShape(deps)))
}).pipe(Layer.unwrap)
