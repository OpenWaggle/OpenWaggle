import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { awaitHostBackgroundTurn } from '../application/host-background-turn'
import { createLogger } from '../logger'
import {
  currentSemanticDiscoverySourceRevision,
  getSessionHostEventRuntime,
  publishSessionHostEvent,
  subscribeSemanticDiscoverySourceChangesAfter,
} from '../session-host/session-host-events'
import {
  describeError,
  describeErrorForPerson,
  userFacingErrorDetail,
} from '../utils/describe-error'
import {
  defaultSessionEmbeddingModel,
  type MultilingualE5SessionEmbeddingModel,
  type SessionEmbeddingModel,
} from './multilingual-e5-session-embedding-model'
import { modelUnavailableCause } from './semantic-discovery-model-readiness'
import { SqliteSessionSemanticProjection } from './sqlite-session-semantic-projection'
import { SqliteSessionTranscriptSemanticProjection } from './sqlite-session-transcript-semantic-projection'

const IDLE_POLL_INTERVAL = '2 seconds'
/**
 * A Session that changed is embedded once it has been quiet this long: a Run's messages each
 * re-queue it, and embedding after every one re-embedded the Session many times per Run (D3).
 */
const SEMANTIC_REEMBED_SETTLE_MS = 15_000
export const SEMANTIC_PROJECTION_FAILURE_RETRY_BASE_MS = 30_000
export const SEMANTIC_PROJECTION_FAILURE_RETRY_CAP_MS = 30 * 60_000
const FAILURE_RETRY_GROWTH = 2
const MODEL_RETRY_FLOOR_MS = 1_000
const logger = createLogger('semantic-session-discovery')

/** How long to wait after the `consecutiveFailures`-th failed pass in a row (1 for the first). */
export function semanticProjectionFailureRetryDelayMs(consecutiveFailures: number) {
  const doublings = Math.max(0, consecutiveFailures - 1)
  return Math.min(
    SEMANTIC_PROJECTION_FAILURE_RETRY_BASE_MS * FAILURE_RETRY_GROWTH ** doublings,
    SEMANTIC_PROJECTION_FAILURE_RETRY_CAP_MS,
  )
}

function waitForSemanticDiscoverySourceChange(afterRevision: number) {
  return Effect.callback<void>((resume) => {
    const release = subscribeSemanticDiscoverySourceChangesAfter(afterRevision, () => {
      resume(Effect.void)
    })
    return Effect.sync(release)
  })
}

/**
 * Background work waits while no client is attached, after one attaches (A-F9), and while the
 * clients' requests are in flight (W12).
 */
export const awaitHostBackgroundWindow = awaitHostBackgroundTurn

function publishReadiness(projection: Pick<SqliteSessionSemanticProjection, 'readiness'>) {
  return projection.readiness().pipe(
    Effect.tap((readiness) =>
      Effect.sync(() => {
        publishSessionHostEvent({
          kind: 'semantic-discovery-readiness-changed',
          readiness,
        })
      }),
    ),
  )
}

function hostIsDraining() {
  return getSessionHostEventRuntime().liveness.isDraining()
}

/**
 * The model is fetched on first use: while it cannot be downloaded (offline, a failed download) a
 * batch waits for the next attempt instead of recording a projection failure. Readiness already
 * reports the model's state.
 */
function waitForModel(error: unknown) {
  const unavailable = modelUnavailableCause(error)
  if (unavailable === null) return null
  const availability = unavailable.availability
  const retryInMs = 'retryAt' in availability ? availability.retryAt - Date.now() : 0
  logger.info('Semantic Session discovery waits for its model', { state: availability.state })
  return Effect.sleep(Math.max(retryInMs, MODEL_RETRY_FLOOR_MS))
}

interface SemanticProjectionLoopTarget {
  readonly modelMetadata: Pick<SessionEmbeddingModel['metadata'], 'id' | 'revision'>
  readonly prepareNextBatch: () => Effect.Effect<{ readonly prepared: number }, unknown>
  readonly recordFailure: (message: string) => Effect.Effect<unknown, unknown>
}

interface SemanticProjectionLoopStepOptions {
  readonly failureLogMessage: string
  readonly onPrepared?: () => Effect.Effect<unknown, unknown>
  readonly onFailureRecorded?: () => Effect.Effect<unknown, unknown>
  readonly sleep?: (delayMs: number) => Effect.Effect<void>
}

export function runSemanticProjectionStep(
  projection: SemanticProjectionLoopTarget,
  consecutiveFailures: number,
  options: SemanticProjectionLoopStepOptions,
) {
  const sleep = options.sleep ?? ((delayMs: number) => Effect.sleep(delayMs))
  return Effect.gen(function* () {
    yield* awaitHostBackgroundWindow
    const sourceRevision = currentSemanticDiscoverySourceRevision()
    const releaseLiveness = yield* Effect.try(() =>
      getSessionHostEventRuntime().liveness.acquire('semantic-preparation'),
    )
    const result = yield* projection
      .prepareNextBatch()
      .pipe(Effect.ensuring(Effect.sync(releaseLiveness)))
    if (result.prepared > 0 && options.onPrepared) yield* options.onPrepared()
    if (result.prepared === 0) {
      yield* Effect.raceFirst(
        waitForSemanticDiscoverySourceChange(sourceRevision),
        Effect.sleep(IDLE_POLL_INTERVAL),
      )
    }
    return 0
  }).pipe(
    Effect.catch((error) => {
      if (hostIsDraining()) return Effect.never
      const modelWait = waitForModel(error)
      if (modelWait !== null) return modelWait.pipe(Effect.as(consecutiveFailures))
      const nextFailures = consecutiveFailures + 1
      const retryDelayMs = semanticProjectionFailureRetryDelayMs(nextFailures)
      return Effect.gen(function* () {
        logger.warn(options.failureLogMessage, {
          error: describeError(error),
          modelId: projection.modelMetadata.id,
          revision: projection.modelMetadata.revision,
          consecutiveFailures: nextFailures,
          retryDelayMs,
        })
        const detail = userFacingErrorDetail(describeErrorForPerson(error))
        const recorded = yield* projection
          .recordFailure(detail)
          .pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }))
        if (recorded && options.onFailureRecorded) {
          yield* options.onFailureRecorded().pipe(Effect.catch(() => Effect.void))
        }
        yield* sleep(retryDelayMs)
        return nextFailures
      })
    }),
  )
}

export function projectionLoop(
  projection: Pick<
    SqliteSessionSemanticProjection,
    'modelMetadata' | 'prepareNextBatch' | 'recordFailure' | 'readiness'
  >,
  consecutiveFailures = 0,
  sleep?: (delayMs: number) => Effect.Effect<void>,
): Effect.Effect<void> {
  return runSemanticProjectionStep(projection, consecutiveFailures, {
    failureLogMessage: 'Semantic Session discovery preparation failed',
    onPrepared: () => publishReadiness(projection),
    onFailureRecorded: () => publishReadiness(projection),
    ...(sleep === undefined ? {} : { sleep }),
  }).pipe(Effect.flatMap((nextFailures) => projectionLoop(projection, nextFailures, sleep)))
}

export function transcriptProjectionLoop(
  projection: Pick<
    SqliteSessionTranscriptSemanticProjection,
    'modelMetadata' | 'prepareNextBatch' | 'recordFailure'
  >,
  consecutiveFailures = 0,
  sleep?: (delayMs: number) => Effect.Effect<void>,
): Effect.Effect<void> {
  return runSemanticProjectionStep(projection, consecutiveFailures, {
    failureLogMessage: 'Semantic transcript preparation failed',
    ...(sleep === undefined ? {} : { sleep }),
  }).pipe(
    Effect.flatMap((nextFailures) => transcriptProjectionLoop(projection, nextFailures, sleep)),
  )
}

/**
 * Scoped: every model download takes the Host's `semantic-preparation` hold, as a batch does, so a
 * Host without a window does not exit partway through it (ADR 0030;
 * src/main/application/session-host-liveness.ts).
 */
export function holdModelDownloads(
  model: Pick<MultilingualE5SessionEmbeddingModel, 'holdDownloadsWith'>,
  acquireHold: () => () => void,
) {
  return Effect.acquireRelease(
    Effect.sync(() => model.holdDownloadsWith(acquireHold)),
    (release) => Effect.sync(release),
  )
}

/**
 * Installed before the Host serves its first client (runtime-host-services.ts): a readiness read
 * in a CLI-spawned Host's first seconds starts a download before the indexers' quiet start.
 */
export const installSessionModelDownloadHold = holdModelDownloads(
  defaultSessionEmbeddingModel,
  () => getSessionHostEventRuntime().liveness.acquire('semantic-preparation'),
)

export const runSessionSemanticDiscoveryBackground = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const projection = new SqliteSessionSemanticProjection(
    sql,
    defaultSessionEmbeddingModel,
    undefined,
    { settleMs: SEMANTIC_REEMBED_SETTLE_MS },
  )
  const transcriptProjection = new SqliteSessionTranscriptSemanticProjection(
    sql,
    defaultSessionEmbeddingModel,
  )
  // Download progress and failures of the model, fetched on first use, reach clients as readiness.
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      defaultSessionEmbeddingModel.onAvailabilityChange(() => {
        Effect.runFork(publishReadiness(projection).pipe(Effect.catch(() => Effect.void)))
      }),
    ),
    (release) => Effect.sync(release),
  )
  yield* Effect.forkScoped(projectionLoop(projection))
  yield* Effect.forkScoped(transcriptProjectionLoop(transcriptProjection))
})
