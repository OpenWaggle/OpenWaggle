import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { PINNED_SESSION_REPOSITORY_STUB } from '../../ports/__tests__/session-projection-pin-stub'
import {
  NOTHING_KEPT,
  SessionProjectionRepository,
} from '../../ports/session-projection-repository'
import { SessionRepository } from '../../ports/session-repository'
import { SessionResourceRepository } from '../../ports/session-resource-repository'
import { makeSessionDetail } from './extension-capability-broker-session-test-utils'
import { makeThinkingLevelDefaultLayer } from './extension-capability-broker-settings-test-utils'
import { emptySessionCatalogMethods } from './session-repository-test-support'

export function makeTrustedMainSessionLayers(projectPath: string) {
  return Layer.mergeAll(
    makeThinkingLevelDefaultLayer(),
    Layer.succeed(SessionProjectionRepository, {
      get: () => Effect.succeed(makeSessionDetail(projectPath)),
      getOptional: () => Effect.succeed(null),
      list: () => Effect.succeed([]),
      listDetails: () => Effect.succeed([]),
      create: ({ projectPath: createdProjectPath }) =>
        Effect.succeed(makeSessionDetail(createdProjectPath)),
      delete: () => Effect.succeed(NOTHING_KEPT),
      archive: () => Effect.void,
      unarchive: () => Effect.void,
      listArchived: () => Effect.succeed([]),
      updateTitle: () => Effect.void,
      assignProvisionalTitle: () => Effect.succeed(true),
      setWorktreePlan: () => Effect.void,
      setAuthorizationMode: () => Effect.void,
      listTurnCheckpoints: () => Effect.succeed([]),
      getTurnDiff: () => Effect.succeed(null),
      getTurnDiffFiles: () => Effect.succeed([]),
      listTurnDiffFiles: () => Effect.succeed({}),
      setTurnCheckpointAnchor: () => Effect.void,
      ...PINNED_SESSION_REPOSITORY_STUB,
    }),
    Layer.succeed(SessionRepository, {
      ...emptySessionCatalogMethods,
      list: () => Effect.succeed([]),
      listArchivedBranches: () => Effect.succeed([]),
      getTree: () => Effect.succeed(null),
      listResourceProjectionPage: () =>
        Effect.succeed({ nodes: [], throughCreatedOrder: null, hasMore: false }),
      getResourceProjectionNodes: () => Effect.succeed([]),
      getWorkspace: () => Effect.succeed(null),
      persistSnapshot: () => Effect.void,
      updateRuntime: () => Effect.void,
      renameBranch: () => Effect.void,
      archiveBranch: () => Effect.void,
      restoreBranch: () => Effect.void,
      updateTreeUiState: () => Effect.void,
      recordActiveRun: () => Effect.void,
      clearActiveRun: () => Effect.void,
      clearInterruptedRuns: () => Effect.void,
      listActiveRunsForRecovery: () => Effect.succeed([]),
      markActiveRunInterrupted: () => Effect.void,
    }),
    Layer.succeed(SessionResourceRepository, {
      upsert: () => Effect.die(new Error('resource upsert is not configured for this test')),
      list: () => Effect.succeed([]),
      listPage: () =>
        Effect.succeed({ resources: [], total: 0, nextCursor: null, orderRevision: 'none' }),
      findById: () => Effect.succeed(null),
      findByOccurrence: () => Effect.succeed(null),
      findByLocator: () => Effect.succeed(null),
      locateImage: () => Effect.succeed(null),
      findByCanonicalKey: () => Effect.succeed(null),
      rekey: () => Effect.die(new Error('resource rekey is not configured for this test')),
      hasOccurrence: () => Effect.succeed(false),
      hasOccurrences: () => Effect.succeed(new Set()),
      findByOccurrences: () => Effect.succeed([]),
      enrichOccurrenceDisplayMetadata: () => Effect.void,
      listByNodeIds: () => Effect.succeed([]),
      listByNodeIdsPage: () =>
        Effect.succeed({ resources: [], total: 0, nextCursor: null, orderRevision: 'none' }),
      listManagedNodeIds: () => Effect.succeed([]),
      getContentLocation: () => Effect.succeed(null),
      getBackfillCursor: () => Effect.succeed(-1),
      advanceBackfillCursor: () => Effect.void,
    }),
  )
}
