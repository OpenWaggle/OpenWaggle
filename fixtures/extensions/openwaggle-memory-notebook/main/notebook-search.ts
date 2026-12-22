import type {
  ExtensionEmbeddingsSdk,
  ExtensionSqliteDatabase,
  MemoryProviderSearchNotesRequest,
  MemoryProviderSearchResult,
} from '@openwaggle/extension-sdk'
import { type NoteRow, noteOfRow, scopeKeyOf } from './notebook-notes.ts'

const DEFAULT_SEARCH_LIMIT = 10
/** How many lexical matches the embeddings re-rank, per result asked for. */
const RERANK_CANDIDATES_PER_RESULT = 4
/** The most texts one `embed` call takes (the Host's limit). */
const MAX_EMBED_TEXTS = 64
/** Words of the details column a passage shows around the match. */
const PASSAGE_WORDS = 16
const DETAILS_COLUMN = 1
/** One match has no order to change. */
const MIN_RESULTS_TO_RERANK = 2
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

interface SearchRow extends NoteRow {
  readonly rank: number
  readonly passage: string
}

/**
 * Each word of the query as an FTS5 phrase with a prefix on its last token, joined with OR. A
 * phrase keeps `alpha_beta` together (the tokenizer splits it at `_`), and the prefix finds a CJK
 * word inside the run of characters the tokenizer keeps as one token (`日本語` in `日本語のメモ`).
 */
export function ftsQueryOf(query: string) {
  return query
    .split(/\s+/u)
    .filter((word) => HAS_LETTER_OR_DIGIT.test(word))
    .map((word) => `"${word.replaceAll('"', '""')}"*`)
    .join(' OR ')
}

async function lexicalResults(
  db: ExtensionSqliteDatabase,
  request: MemoryProviderSearchNotesRequest,
  limit: number,
  now: number,
) {
  const match = ftsQueryOf(request.query)
  if (match.length === 0) return []
  const rows = await db.query<SearchRow>(
    `SELECT n.*, bm25(notes_fts) AS rank,
        snippet(notes_fts, ${DETAILS_COLUMN}, '', '', '…', ${PASSAGE_WORDS}) AS passage
      FROM notes_fts JOIN notes n ON n.row_id = notes_fts.rowid
      WHERE notes_fts MATCH ? AND n.scope_key = ? AND (n.expires_at IS NULL OR n.expires_at > ?)
      ORDER BY rank
      LIMIT ?`,
    [match, scopeKeyOf(request.scope), now, limit],
  )
  return rows.map((row) => {
    const result: MemoryProviderSearchResult = {
      note: noteOfRow(row),
      // bm25 is lower for a better match; a provider's score is higher for one.
      score: -row.rank,
      ...(row.details !== null && row.passage.length > 0 ? { passage: row.passage } : {}),
    }
    return result
  })
}

function cosine(left: readonly number[], right: readonly number[]) {
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (const [index, value] of left.entries()) {
    const other = right[index] ?? 0
    dot += value * other
    leftNorm += value * value
    rightNorm += other * other
  }
  const norms = Math.sqrt(leftNorm) * Math.sqrt(rightNorm)
  return norms === 0 ? 0 : dot / norms
}

async function embeddingsReady(embeddings: ExtensionEmbeddingsSdk | undefined) {
  if (embeddings === undefined) return false
  const info = await embeddings.info()
  return info.available
}

/** The lexical matches ordered by how close each note is to the query, or null to keep them. */
async function rerankedResults(
  embeddings: ExtensionEmbeddingsSdk,
  query: string,
  results: readonly MemoryProviderSearchResult[],
  signal: AbortSignal | undefined,
) {
  const queryEmbedding = await embeddings.embed({ texts: [query], purpose: 'query' })
  signal?.throwIfAborted()
  const passageEmbeddings = await embeddings.embed({
    texts: results.map((result) => [result.note.text, result.note.details ?? ''].join('\n').trim()),
    purpose: 'passage',
  })
  signal?.throwIfAborted()
  const [queryVector] = queryEmbedding.available ? queryEmbedding.vectors : []
  if (queryVector === undefined || !passageEmbeddings.available) return null
  return results
    .map((result, index) => ({
      ...result,
      score: cosine(queryVector, passageEmbeddings.vectors[index] ?? []),
    }))
    .sort((left, right) => right.score - left.score)
}

/**
 * FTS5 matches in the scope, best first. When OpenWaggle's local embedding model is ready, the
 * matches are re-ranked by their cosine similarity to the query; when it is missing, downloading
 * or failing, the lexical order stands, which is the degradation ADR 0097 asks of a provider.
 */
export async function searchNotebook(input: {
  readonly db: ExtensionSqliteDatabase
  readonly embeddings: ExtensionEmbeddingsSdk | undefined
  readonly request: MemoryProviderSearchNotesRequest
  readonly now: number
}) {
  const limit = input.request.limit ?? DEFAULT_SEARCH_LIMIT
  const rerank = await embeddingsReady(input.embeddings).catch(() => false)
  const candidates = rerank
    ? Math.min(limit * RERANK_CANDIDATES_PER_RESULT, MAX_EMBED_TEXTS)
    : limit
  const lexical = await lexicalResults(input.db, input.request, candidates, input.now)
  input.request.signal?.throwIfAborted()
  if (!rerank || input.embeddings === undefined || lexical.length < MIN_RESULTS_TO_RERANK) {
    return lexical.slice(0, limit)
  }
  // A model that fails mid-search leaves the lexical order, as an unavailable one does.
  const reranked = await rerankedResults(
    input.embeddings,
    input.request.query,
    lexical,
    input.request.signal,
  ).catch((error: unknown) => {
    if (input.request.signal?.aborted === true) throw error
    return null
  })
  return (reranked ?? lexical).slice(0, limit)
}
