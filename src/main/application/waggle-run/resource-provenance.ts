import type { SessionId } from '@shared/types/brand'
import type { SessionContentTree } from '@shared/types/session'
import { formatErrorMessage } from '@shared/utils/node-error'
import { createLogger } from '../../logger'
import type { SessionRepositoryShape } from '../../ports/session-repository'
import { loadPersistedRunNodes } from '../session-resource-node-mapping'

const logger = createLogger('waggle-run-service')

/** The tree the Waggle run's snapshot left and the nodes it added; neither when the read fails. */
export function loadPersistedWaggleNodes(
  sessionRepository: SessionRepositoryShape,
  run: { readonly sessionId: SessionId; readonly runId: string },
  existingTree: SessionContentTree | null,
) {
  return loadPersistedRunNodes({
    sessions: sessionRepository,
    sessionId: run.sessionId,
    existingTree,
    onReadFailure: (error) =>
      logger.warn('Failed to reload persisted Waggle tree for resource provenance', {
        sessionId: run.sessionId,
        runId: run.runId,
        error: formatErrorMessage(error),
      }),
  })
}
