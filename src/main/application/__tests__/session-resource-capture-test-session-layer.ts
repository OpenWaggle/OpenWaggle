import type { SessionContentTree, SessionContentWorkspace } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SessionRepository } from '../../ports/session-repository'
import { emptySessionCatalogMethods } from './session-repository-test-support'

export function sessionResourceTestSessionLayer(sessionWorkingPath?: string) {
  const tree = sessionWorkingPath
    ? fromPartial<SessionContentTree>({
        session: { projectPath: sessionWorkingPath, workspaceKind: 'local' },
      })
    : null
  return Layer.succeed(
    SessionRepository,
    SessionRepository.of({
      ...emptySessionCatalogMethods,
      list: () => Effect.succeed([]),
      listArchivedBranches: () => Effect.succeed([]),
      getTree: () => Effect.succeed(tree),
      listResourceProjectionPage: () =>
        Effect.succeed({ nodes: [], throughCreatedOrder: null, hasMore: false }),
      getResourceProjectionNodes: () => Effect.succeed([]),
      getWorkspace: () =>
        Effect.succeed(
          tree
            ? fromPartial<SessionContentWorkspace>({
                tree,
                activeBranchId: null,
                activeNodeId: null,
                transcriptPath: [],
              })
            : null,
        ),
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
  )
}
