import { Schema, safeDecodeUnknown } from '@shared/schema'
import { usageCostDaySchema, usageCostSessionOriginSchema } from '@shared/schemas/usage-cost'
import type { UsageCostScanSession } from '../../../domain/usage-cost/usage-cost-aggregate'
import { createLogger } from '../../../logger'
import { isNotFound, withFileSystem } from '../../../platform/platform-file-errors'
import { platformPath } from '../../../platform/platform-services'

/**
 * The scanner's per-file session summaries, kept on disk between Session Host runs
 * (docs/specs/usage-cost-layouts.md). A summary holds token counts, costs, models, days, the title
 * and the folder a session ran in, and no file contents; an unnamed session's title is the start of
 * its first prompt, as Pi titles it. The whole file is dropped when its format, OpenWaggle's parser,
 * Pi's version (estimates come from Pi's catalog) or the time zone (days are local)
 * changed; deleting it only costs one full read of the session files.
 */

const logger = createLogger('usage-cost-summaries')
const FILE_MODE = 0o600
const DIRECTORY_MODE = 0o700
const SUMMARY_FORMAT_VERSION = 1

/** A session file's summary: everything the scan keeps except the project it resolves to. */
export type UsageCostSessionSummary = Omit<UsageCostScanSession, 'resolvedProjectPath'>

export interface UsageCostSummaryEntry {
  readonly size: number
  readonly mtimeMs: number
  readonly summary: UsageCostSessionSummary
}

/** What a stored file is valid for. */
export interface UsageCostSummaryFingerprint {
  /** `USAGE_COST_PARSER_VERSION`: OpenWaggle's own parsing, which a release can change. */
  readonly parserVersion: number
  readonly piVersion: string
  readonly timeZone: string
}

export interface UsageCostSummaryStore {
  readonly load: () => Promise<ReadonlyMap<string, UsageCostSummaryEntry>>
  readonly save: (entries: ReadonlyMap<string, UsageCostSummaryEntry>) => Promise<void>
}

const storedBucketSchema = Schema.Struct({
  ...usageCostDaySchema.fields,
  provider: Schema.String,
  modelId: Schema.String,
})

const storedEntrySchema = Schema.Struct({
  size: Schema.Number,
  mtimeMs: Schema.Number,
  summary: Schema.Struct({
    file: Schema.String,
    sessionId: Schema.NullOr(Schema.String),
    title: Schema.NullOr(Schema.String),
    cwd: Schema.NullOr(Schema.String),
    origin: usageCostSessionOriginSchema,
    startedAtMs: Schema.NullOr(Schema.Number),
    lastActivityMs: Schema.NullOr(Schema.Number),
    buckets: Schema.Array(storedBucketSchema),
  }),
})

const storedFileSchema = Schema.Struct({
  version: Schema.Literal(SUMMARY_FORMAT_VERSION),
  parserVersion: Schema.Number,
  piVersion: Schema.String,
  timeZone: Schema.String,
  entries: Schema.Array(storedEntrySchema),
})

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function readStoredFile(file: string) {
  try {
    const parsed: unknown = JSON.parse(
      await withFileSystem((fs) => fs.readFileString(file, 'utf8')),
    )
    return parsed
  } catch (error) {
    if (!isNotFound(error)) {
      logger.warn('Ignoring unreadable Usage & Cost summaries', { error: errorMessage(error) })
    }
    return null
  }
}

async function writeAtomically(file: string, text: string) {
  await withFileSystem((fs) =>
    fs.makeDirectory(platformPath().dirname(file), { recursive: true, mode: DIRECTORY_MODE }),
  )
  const temporary = `${file}.${globalThis.crypto.randomUUID()}.tmp`
  try {
    await withFileSystem((fs) => fs.writeFileString(temporary, text, { mode: FILE_MODE }))
    await withFileSystem((fs) => fs.rename(temporary, file))
  } catch (error) {
    await withFileSystem((fs) => fs.remove(temporary, { force: true })).catch(() => undefined)
    throw error
  }
}

/** Summaries stored as one JSON file, valid only for `fingerprint`. */
export function createFileUsageCostSummaryStore(
  file: string | (() => string),
  fingerprint: UsageCostSummaryFingerprint,
) {
  const location = typeof file === 'string' ? () => file : file
  const load = async () => {
    const entries = new Map<string, UsageCostSummaryEntry>()
    const parsed: unknown = await readStoredFile(location())
    if (parsed === null) return entries
    const decoded = safeDecodeUnknown(storedFileSchema, parsed)
    if (!decoded.success) {
      logger.warn('Ignoring invalid Usage & Cost summaries', { issues: decoded.issues })
      return entries
    }
    const stored = decoded.data
    if (
      stored.parserVersion !== fingerprint.parserVersion ||
      stored.piVersion !== fingerprint.piVersion ||
      stored.timeZone !== fingerprint.timeZone
    ) {
      return entries
    }
    for (const entry of stored.entries) entries.set(entry.summary.file, entry)
    return entries
  }

  const save = async (entries: ReadonlyMap<string, UsageCostSummaryEntry>) => {
    const payload = {
      version: SUMMARY_FORMAT_VERSION,
      ...fingerprint,
      entries: [...entries.values()],
    } satisfies typeof storedFileSchema.Encoded
    await writeAtomically(location(), `${JSON.stringify(payload)}\n`)
  }

  const store: UsageCostSummaryStore = { load, save }
  return store
}

/**
 * Parsed summaries by file, loaded once from the store and written back after a scan that changed
 * them. Writing never holds up an answer, and one write runs at a time.
 */
export function createSummaryCache(store: UsageCostSummaryStore | undefined) {
  let loaded: Promise<Map<string, UsageCostSummaryEntry>> | null = null
  let dirty = false
  let writing: Promise<void> = Promise.resolve()

  function entries() {
    loaded ??= (store?.load() ?? Promise.resolve(new Map())).then(
      (stored) => new Map(stored),
      (error: unknown) => {
        logger.warn('Reading Usage & Cost summaries failed', { error: String(error) })
        return new Map()
      },
    )
    return loaded
  }

  function markDirty() {
    dirty = true
  }

  function persist() {
    if (store === undefined) return
    writing = writing
      .then(async () => {
        if (!dirty) return
        dirty = false
        try {
          await store.save(await entries())
        } catch (error) {
          // Try again after the next scan, even when no file changed by then.
          dirty = true
          throw error
        }
      })
      .catch((error: unknown) => {
        logger.warn('Saving Usage & Cost summaries failed', { error: String(error) })
      })
  }

  return { entries, markDirty, persist }
}
