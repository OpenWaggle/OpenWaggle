/**
 * Word search over the Vault provider's index (#622 decision 24): FTS5 ranks passages by BM25, a
 * page's title counting more than its text, and each page shows by its best passage. Every word of
 * the query must match first; when that finds too few pages, pages matching some of the words
 * follow, ranked below. Words match as prefixes, so "spreadsheet" finds "spreadsheets".
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import { VAULT_FOLD_FUNCTION as FOLD_FUNCTION, type VaultIndexDatabase } from './vault-index'

const TITLE_WEIGHT = 4
const TEXT_WEIGHT = 1
/** Passages fetched per page asked for, so pages with several matching passages still fill it. */
const PASSAGES_PER_PAGE = 8
const MIN_PASSAGES = 50
const LIKE_ESCAPE = '\\'

/** Which part of the vault a set of notes searches (`scopeFolders` in vault-layout.ts). */
export interface VaultSearchFolders {
  readonly within: string | null
  readonly outside: readonly string[]
}

/** One page a search found: where it is, its best passage, and its score, higher first. */
export interface PageHit {
  readonly path: string
  readonly passageId: number
  readonly passage: string
  readonly score: number
}

const hitRowSchema = Schema.Struct({
  id: Schema.Number,
  path: Schema.String,
  text: Schema.String,
  rank: Schema.Number,
})

/** The words of a query, each a quoted FTS5 prefix term, so no operator gets through. */
export function queryTerms(query: string) {
  return (query.match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => `"${word}"*`)
}

function likePrefix(folder: string) {
  const escaped = folder
    .toLowerCase()
    .replace(/[\\%_]/g, (character) => `${LIKE_ESCAPE}${character}`)
  return `${escaped}/%`
}

/** SQL that keeps passages of pages in the searched folders, with its parameters. */
export function pathCondition(folders: VaultSearchFolders, column: string) {
  const inFolder = `(${FOLD_FUNCTION}(${column}) = ? OR ${FOLD_FUNCTION}(${column}) LIKE ? ESCAPE '${LIKE_ESCAPE}')`
  const conditions: string[] = []
  const parameters: string[] = []
  if (folders.within !== null) {
    conditions.push(inFolder)
    parameters.push(folders.within.toLowerCase(), likePrefix(folders.within))
  }
  for (const folder of folders.outside) {
    conditions.push(`NOT ${inFolder}`)
    parameters.push(folder.toLowerCase(), likePrefix(folder))
  }
  return { sql: conditions.length === 0 ? '1' : conditions.join(' AND '), parameters }
}

function matchingPassages(
  db: VaultIndexDatabase,
  match: string,
  folders: VaultSearchFolders,
  limit: number,
) {
  const condition = pathCondition(folders, 'p.path')
  const rows = db
    .prepare(
      `SELECT p.id AS id, p.path AS path, p.text AS text,
         bm25(passages_fts, ${String(TITLE_WEIGHT)}, ${String(TEXT_WEIGHT)}) AS rank
       FROM passages_fts JOIN passages p ON p.id = passages_fts.rowid
       WHERE passages_fts MATCH ? AND ${condition.sql}
       ORDER BY rank LIMIT ?`,
    )
    .all(match, ...condition.parameters, Math.max(MIN_PASSAGES, limit * PASSAGES_PER_PAGE))
  return rows.flatMap((value) => {
    const decoded = safeDecodeUnknown(hitRowSchema, value)
    return decoded.success ? [decoded.data] : []
  })
}

/** Each page once, by its best passage, in rank order, among pages `accept` lets through. */
function bestPerPage(rows: ReturnType<typeof matchingPassages>, accept: (path: string) => boolean) {
  const hits = new Map<string, PageHit>()
  for (const row of rows) {
    if (hits.has(row.path) || !accept(row.path)) continue
    hits.set(row.path, { path: row.path, passageId: row.id, passage: row.text, score: -row.rank })
  }
  return [...hits.values()]
}

/** Pages whose words match the query, best first, at most `limit`. */
export function wordSearch(
  db: VaultIndexDatabase,
  input: {
    readonly query: string
    readonly folders: VaultSearchFolders
    readonly limit: number
    readonly accept: (path: string) => boolean
  },
) {
  const terms = queryTerms(input.query)
  if (terms.length === 0) return []
  const every = bestPerPage(
    matchingPassages(db, terms.join(' AND '), input.folders, input.limit),
    input.accept,
  )
  if (every.length >= input.limit || terms.length === 1) return every.slice(0, input.limit)
  const found = new Set(every.map((hit) => hit.path))
  const some = bestPerPage(
    matchingPassages(db, terms.join(' OR '), input.folders, input.limit),
    (path) => !found.has(path) && input.accept(path),
  )
  return [...every, ...some].slice(0, input.limit)
}
