import type * as SqlClient from 'effect/sql/SqlClient'
import type { SemanticDiscoveryReadiness } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'
import {
  SESSION_SEMANTIC_DISCOVERY_STORAGE_POLICY,
  type SessionSemanticDiscoveryStoragePolicy,
} from '../domain/session-semantic-discovery-storage-policy'
import type { SessionEmbeddingModel } from './multilingual-e5-session-embedding-model'
import { sessionDiscoveryDocument } from './session-discovery-document'
import { embedPassagesInBatches } from './session-embedding-batches'
import { withModelAvailability } from './semantic-discovery-model-readiness'
import {
  loadSessionSemanticProjectionRows,
  publishSessionSemanticProjectionBatch,
} from './sqlite-session-semantic-projection-batch'
import {
  loadSemanticProjectionCounts,
  loadSemanticProjectionStorageCounts,
} from './sqlite-session-semantic-projection-counts'
import {
  reconcileSemanticProjectionModel,
  reconcileSemanticProjectionStorage,
  semanticProjectionReadinessStatus,
} from './sqlite-session-semantic-projection-source'

export { sessionDiscoveryDocument } from './session-discovery-document'

/** Sessions per committed batch: progress is saved every few seconds of inference (D3). */
const DEFAULT_PROJECTION_BATCH_SIZE = 64
/** Passages per inference call: 32 raised the ONNX arena peak by ~250 MB (D3). */
export const EMBEDDING_INFERENCE_BATCH_SIZE = 8
interface SemanticStateRow {
  readonly status: 'preparing' | 'ready' | 'failed'
  readonly model_id: string
  readonly model_revision: string
  readonly snapshot_revision: number
  readonly prepared_count: number
  readonly pending_count: number
  readonly preparation_operation_id: string | null
  readonly failure_message: string | null
  readonly updated_at: number
  readonly eligible_count: number
}
export class SqliteSessionSemanticProjection {
  readonly #preparationOperationId = globalThis.crypto.randomUUID()
  #modelRevisionReconciled = false
  #storageReconciled = false

  readonly modelMetadata: SessionEmbeddingModel['metadata']
  private readonly sql: SqlClient.SqlClient
  private readonly model: SessionEmbeddingModel
  private readonly storagePolicy: SessionSemanticDiscoveryStoragePolicy
  /** `settleMs`: a Session is embedded once it has not changed for this long (D3). */
  private readonly options: { readonly settleMs?: number; readonly now?: () => number }

  constructor(
    sql: SqlClient.SqlClient,
    model: SessionEmbeddingModel,
    storagePolicy: SessionSemanticDiscoveryStoragePolicy = SESSION_SEMANTIC_DISCOVERY_STORAGE_POLICY,
    options: { readonly settleMs?: number; readonly now?: () => number } = {},
  ) {
    this.sql = sql
    this.model = model
    this.modelMetadata = model.metadata
    this.storagePolicy = storagePolicy
    this.options = options
    if (!Number.isSafeInteger(storagePolicy.recordLimit) || storagePolicy.recordLimit < 1) {
      throw new Error('Semantic discovery record limit must be a positive safe integer.')
    }
  }

  readiness() {
    return this.#storedReadiness().pipe(
      Effect.flatMap((readiness) => withModelAvailability(readiness, this.model)),
    )
  }

  #storedReadiness() {
    return Effect.gen({ self: this }, function* () {
      yield* this.#ensureProjectionStorage()
      const rows = yield* this.sql<SemanticStateRow>`
        SELECT status, model_id, model_revision, snapshot_revision,
          counts.hot_prepared_count AS prepared_count,
          counts.hot_pending_count AS pending_count,
          preparation_operation_id, failure_message, updated_at,
          counts.session_count AS eligible_count
        FROM session_semantic_discovery_state
        CROSS JOIN (${loadSemanticProjectionStorageCounts(
          this.sql,
          this.model,
          this.storagePolicy.recordLimit,
        )}) AS counts
        WHERE singleton = 1
      `
      const row = rows[0]
      if (!row) {
        const pending = yield* loadSemanticProjectionCounts(
          this.sql,
          this.model,
          this.storagePolicy.recordLimit,
        )
        return {
          status: 'unavailable',
          pendingCount: pending[0]?.pending ?? 0,
          reason: 'Semantic discovery has not been prepared.',
        } satisfies SemanticDiscoveryReadiness
      }
      const status = semanticProjectionReadinessStatus(row, this.storagePolicy.recordLimit)
      const partial = status === 'partial'
      return {
        status,
        modelId: row.model_id,
        modelRevision: row.model_revision,
        snapshotRevision: row.snapshot_revision,
        coverage: row.eligible_count === 0 ? 1 : row.prepared_count / row.eligible_count,
        pendingCount: row.pending_count,
        updatedAt: row.updated_at,
        ...(row.preparation_operation_id
          ? { preparationOperationId: row.preparation_operation_id }
          : {}),
        ...(partial
          ? {
              reason:
                `Semantic discovery covers the ${String(this.storagePolicy.recordLimit)} most ` +
                `recently updated Sessions out of ${String(row.eligible_count)}; older Sessions ` +
                'remain discoverable through lexical search.',
            }
          : row.failure_message
            ? { reason: row.failure_message }
            : {}),
      } satisfies SemanticDiscoveryReadiness
    })
  }
  prepareNextBatch(limit = DEFAULT_PROJECTION_BATCH_SIZE) {
    return Effect.gen({ self: this }, function* () {
      yield* this.#prepareProjectionStorage()
      const rows = yield* loadSessionSemanticProjectionRows(
        this.sql,
        limit,
        this.storagePolicy.recordLimit,
        this.options.settleMs === undefined
          ? undefined
          : (this.options.now ?? Date.now)() - this.options.settleMs,
      )
      if (rows.length === 0) {
        return { prepared: 0, pending: 0 }
      }
      yield* this.#markPreparing()
      const documents = rows.map(sessionDiscoveryDocument)
      const vectors = yield* Effect.tryPromise({
        try: () => embedPassagesInBatches(this.model, documents, EMBEDDING_INFERENCE_BATCH_SIZE),
        catch: (cause) => new Error('Semantic Session projection failed.', { cause }),
      })
      return yield* publishSessionSemanticProjectionBatch(
        this.sql,
        this.model,
        rows,
        vectors,
        this.#preparationOperationId,
        Date.now(),
        this.storagePolicy.recordLimit,
      )
    })
  }
  recordFailure(message: string) {
    return Effect.gen({ self: this }, function* () {
      yield* this.#reconcileProjectionStorage()
      const counts = yield* loadSemanticProjectionCounts(
        this.sql,
        this.model,
        this.storagePolicy.recordLimit,
      )
      const count = counts[0] ?? { prepared: 0, pending: 0, revision: 0 }
      yield* this.sql`
        INSERT INTO session_semantic_discovery_state (
          singleton, status, model_id, model_revision, dimensions,
          snapshot_revision, prepared_count, pending_count,
          preparation_operation_id, failure_message, updated_at
        ) VALUES (
          ${1}, ${'failed'}, ${this.model.metadata.id}, ${this.model.metadata.revision},
          ${this.model.metadata.dimensions}, ${count.revision}, ${count.prepared},
          ${count.pending}, ${this.#preparationOperationId}, ${message}, ${Date.now()}
        )
        ON CONFLICT(singleton) DO UPDATE SET status = excluded.status,
          model_id = excluded.model_id, model_revision = excluded.model_revision,
          dimensions = excluded.dimensions, snapshot_revision = excluded.snapshot_revision,
          prepared_count = excluded.prepared_count, pending_count = excluded.pending_count,
          preparation_operation_id = excluded.preparation_operation_id,
          failure_message = excluded.failure_message, updated_at = excluded.updated_at
      `
    })
  }

  #markPreparing() {
    return Effect.gen({ self: this }, function* () {
      const counts = yield* loadSemanticProjectionCounts(
        this.sql,
        this.model,
        this.storagePolicy.recordLimit,
      )
      const count = counts[0] ?? { prepared: 0, pending: 0, revision: 0 }
      yield* this.sql`
        INSERT INTO session_semantic_discovery_state (
          singleton, status, model_id, model_revision, dimensions,
          snapshot_revision, prepared_count, pending_count,
          preparation_operation_id, updated_at
        ) VALUES (
          ${1}, ${'preparing'}, ${this.model.metadata.id}, ${this.model.metadata.revision},
          ${this.model.metadata.dimensions}, ${count.revision}, ${count.prepared},
          ${count.pending}, ${this.#preparationOperationId}, ${Date.now()}
        )
        ON CONFLICT(singleton) DO UPDATE SET status = excluded.status,
          model_id = excluded.model_id, model_revision = excluded.model_revision,
          dimensions = excluded.dimensions, snapshot_revision = excluded.snapshot_revision,
          prepared_count = excluded.prepared_count, pending_count = excluded.pending_count,
          preparation_operation_id = excluded.preparation_operation_id,
          failure_message = NULL, updated_at = excluded.updated_at
      `
    })
  }

  #ensureModelRevision() {
    return Effect.gen({ self: this }, function* () {
      if (this.#modelRevisionReconciled) return
      yield* reconcileSemanticProjectionModel(
        this.sql,
        this.model,
        this.#preparationOperationId,
        this.storagePolicy,
      )
      this.#modelRevisionReconciled = true
    })
  }

  #ensureProjectionStorage() {
    return Effect.gen({ self: this }, function* () {
      yield* this.#ensureModelRevision()
      if (this.#storageReconciled) return
      yield* this.#reconcileProjectionStorage()
    })
  }

  #prepareProjectionStorage() {
    return Effect.gen({ self: this }, function* () {
      yield* this.#ensureProjectionStorage()
      const rows = yield* loadSemanticProjectionStorageCounts(
        this.sql,
        this.model,
        this.storagePolicy.recordLimit,
      )
      const row = rows[0]
      if (!row) return
      const queueExceedsLimit = row.pending_count > this.storagePolicy.recordLimit
      const expectedHotRecordCount = Math.min(row.session_count, this.storagePolicy.recordLimit)
      const storageTierIsCurrent =
        row.prepared_count === row.hot_prepared_count &&
        row.pending_count === row.hot_pending_count &&
        row.hot_prepared_count + row.hot_pending_count === expectedHotRecordCount
      if (!queueExceedsLimit && storageTierIsCurrent) return
      yield* this.#reconcileProjectionStorage()
    })
  }

  #reconcileProjectionStorage() {
    return Effect.gen({ self: this }, function* () {
      yield* this.#ensureModelRevision()
      yield* reconcileSemanticProjectionStorage(
        this.sql,
        this.model,
        this.#preparationOperationId,
        this.storagePolicy,
      )
      this.#storageReconciled = true
    })
  }
}
