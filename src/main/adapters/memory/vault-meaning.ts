/**
 * Meaning search over the Vault provider's index (#622 decision 24), with `multilingual-e5-small`,
 * the model and child process Session search uses. Word search works from the first operation;
 * meaning search joins once the model is on disk and the vault's passages are embedded. After
 * each operation the passages without a vector are embedded in the background, a batch at a time,
 * so a changed page catches up on its own. A query is embedded at search time and compared with
 * every vector of the searched folders.
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import { createLogger } from '../../logger'
import type { SessionEmbeddingModel } from '../multilingual-e5-session-embedding-model'
import type { VaultIndexDatabase } from './vault-index'
import { type PageHit, pathCondition, type VaultSearchFolders } from './vault-search'

const logger = createLogger('vault')

/** Passages embedded per call to the model. */
const EMBED_BATCH = 32
/** A query whose embedding takes longer gets word results only. */
const QUERY_TIMEOUT_MS = 10_000
const FLOAT_BYTES = 4

export interface VaultMeaning {
  /** Starts embedding passages that have no vector yet, unless that already runs. */
  readonly catchUp: () => void
  readonly settled: () => Promise<void>
  readonly stop: () => void
  /** Pages nearest the query in meaning, best first; none until the model and vectors are ready. */
  readonly search: (input: {
    readonly query: string
    readonly folders: VaultSearchFolders
    readonly limit: number
    readonly accept: (path: string) => boolean
  }) => Promise<readonly PageHit[]>
}

const pendingRowSchema = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  text: Schema.String,
})
const vectorRowSchema = Schema.Struct({
  id: Schema.Number,
  path: Schema.String,
  vector: Schema.Uint8Array,
})
const textRowSchema = Schema.Struct({ text: Schema.String })

function normalized(vector: Float32Array) {
  let sum = 0
  for (const value of vector) sum += value * value
  const length = Math.sqrt(sum) || 1
  return vector.map((value) => value / length)
}

function bytesOf(vector: Float32Array) {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)
}

/** The vector stored as bytes; copied first, as a blob may not start on a 4-byte boundary. */
function vectorOf(bytes: Uint8Array) {
  return new Float32Array(new Uint8Array(bytes).buffer, 0, Math.floor(bytes.length / FLOAT_BYTES))
}

function dot(left: Float32Array, right: Float32Array) {
  let sum = 0
  for (let index = 0; index < left.length; index += 1) {
    sum += (left[index] ?? 0) * (right[index] ?? 0)
  }
  return sum
}

function decodedRows<A>(schema: Schema.Codec<A>, rows: readonly unknown[]) {
  return rows.flatMap((value) => {
    const decoded = safeDecodeUnknown(schema, value)
    return decoded.success ? [decoded.data] : []
  })
}

function withTimeout<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export function createVaultMeaning(db: VaultIndexDatabase, model: SessionEmbeddingModel) {
  let running: Promise<void> | null = null
  let stopped = false
  const pending = db.prepare(
    `SELECT p.id AS id, p.title AS title, p.text AS text FROM passages p
     LEFT JOIN passage_vectors v ON v.passage_id = p.id WHERE v.passage_id IS NULL LIMIT ?`,
  )
  const store = db.prepare(
    'INSERT OR REPLACE INTO passage_vectors (passage_id, vector) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM passages WHERE id = ?)',
  )

  async function ready() {
    const availability = model.availability ? await model.availability() : null
    return availability === null || availability.state === 'ready'
  }

  async function embedPending() {
    while (!stopped && (await ready())) {
      const rows = decodedRows(pendingRowSchema, pending.all(EMBED_BATCH))
      if (rows.length === 0) return
      const vectors = await model.embedPassages(
        rows.map((row) => `${row.title}\n${row.text}`.trim()),
      )
      if (stopped) return
      db.transaction(() => {
        rows.forEach((row, index) => {
          const vector = vectors[index]
          if (vector) store.run(row.id, bytesOf(normalized(vector)), row.id)
        })
      })()
    }
  }

  const meaning: VaultMeaning = {
    catchUp: () => {
      if (running || stopped) return
      running = embedPending()
        .catch((error: unknown) => {
          logger.warn('Vault pages could not be indexed for meaning search', {
            error: String(error),
          })
        })
        .finally(() => {
          running = null
        })
    },
    settled: async () => {
      while (running) await running
    },
    stop: () => {
      stopped = true
    },
    search: async (input) => {
      if (stopped || !(await ready())) return []
      if (db.prepare('SELECT 1 FROM passage_vectors LIMIT 1').get() === undefined) return []
      const embedded = await withTimeout(model.embedQueries([input.query]), QUERY_TIMEOUT_MS)
      const query = embedded?.[0]
      if (!query || stopped) return []
      const unit = normalized(query)
      const condition = pathCondition(input.folders, 'p.path')
      const rows = db
        .prepare(
          `SELECT v.passage_id AS id, p.path AS path, v.vector AS vector
           FROM passage_vectors v JOIN passages p ON p.id = v.passage_id WHERE ${condition.sql}`,
        )
        .all(...condition.parameters)
      const scored = decodedRows(vectorRowSchema, rows)
        .map((row) => ({ id: row.id, path: row.path, score: dot(unit, vectorOf(row.vector)) }))
        .sort((left, right) => right.score - left.score)
      const best = new Map<string, { readonly id: number; readonly score: number }>()
      for (const row of scored) {
        if (best.size >= input.limit) break
        if (!best.has(row.path) && input.accept(row.path)) best.set(row.path, row)
      }
      const text = db.prepare('SELECT text FROM passages WHERE id = ?')
      return [...best].map(([path, row]) => {
        const passage = decodedRows(textRowSchema, [text.get(row.id)])[0]?.text ?? ''
        const hit: PageHit = { path, passageId: row.id, passage, score: row.score }
        return hit
      })
    },
  }
  return meaning
}
