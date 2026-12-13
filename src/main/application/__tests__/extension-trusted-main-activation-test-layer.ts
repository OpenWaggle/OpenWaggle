import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { PINNED_SESSION_REPOSITORY_STUB } from '../../ports/__tests__/session-projection-pin-stub'
import { ActiveProjectChangeService } from '../../ports/active-project-change-service'
import { DocsBundleService } from '../../ports/docs-bundle-service'
import {
  NOTHING_KEPT,
  SessionProjectionRepository,
} from '../../ports/session-projection-repository'
import { SessionRepository } from '../../ports/session-repository'
import { SessionResourceRepository } from '../../ports/session-resource-repository'
import type { AppLoggerService } from '../../services/logger-service'
import { AppLogger } from '../../services/logger-service'
import { EmptySessionResourceRepositoryTestLayer } from './empty-session-resource-repository-test-layer'
import { makeSessionDetail } from './extension-capability-broker-session-test-utils'
import { makeBrokerSettingsLayer } from './extension-capability-broker-settings-test-utils'
import { makeExtensionStorageRepositoryLayer } from './extension-capability-broker-storage-repository-test-utils'
import { emptySessionCatalogMethods } from './session-repository-test-support'

const PROJECT_PATH = '/tmp/project'

function makeLoggerLayer() {
  const logger: AppLoggerService = {
    debug: () => Effect.void,
    info: () => Effect.void,
    warn: () => Effect.void,
    error: () => Effect.void,
  }
  return Layer.succeed(AppLogger, logger)
}

function makeDocsBundleLayer() {
  return Layer.succeed(DocsBundleService, {
    getBundlePath: () => Effect.succeed('/tmp/docs'),
    loadBundle: () =>
      Effect.succeed({
        bundlePath: '/tmp/docs',
        generatedAt: '2026-01-01T00:00:00.000Z',
        topics: [],
      }),
    listTopics: () => Effect.succeed([]),
    resolveTopic: () => Effect.succeed(null),
  })
}

function makeSessionLayers() {
  return Layer.mergeAll(
    Layer.succeed(SessionProjectionRepository, {
      get: () => Effect.succeed(makeSessionDetail(PROJECT_PATH)),
      getOptional: () => Effect.succeed(null),
      list: () => Effect.succeed([]),
      listDetails: () => Effect.succeed([]),
      create: ({ projectPath }) => Effect.succeed(makeSessionDetail(projectPath)),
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

export const TrustedMainActivationDependenciesTestLayer = Layer.mergeAll(
  Layer.succeed(ActiveProjectChangeService, {
    reconcileTrustedMainExtensions: () => Effect.void,
  }),
  makeLoggerLayer(),
  makeDocsBundleLayer(),
  makeExtensionStorageRepositoryLayer([]),
  makeBrokerSettingsLayer(PROJECT_PATH),
  makeSessionLayers(),
  EmptySessionResourceRepositoryTestLayer,
)
