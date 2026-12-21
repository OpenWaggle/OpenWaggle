/**
 * One Comb store folder: reading its notes, and changing them under a write lock. The lock is a
 * hidden lock folder beside the notes that every Session Host takes before it writes, so two
 * Hosts sharing a synced folder do not interleave writes to `index.md` and `log.md`. Readers take
 * no lock: every file is replaced whole by a rename. The index is rebuilt from the note files at
 * every write, so a change another tool made, or a write a synced copy lost, is listed again at
 * the next one.
 */
import { isNoteId, type Note, type NoteId, type NoteScope } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import { platformPath } from '../../platform/platform-services'
import { MemoryProviderError } from '../../ports/memory-provider'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import { ProcessFileLockLostError, withProcessFileLock } from '../mcp/process-file-lock'
import {
  type CombIndexReading,
  type CombLogChange,
  combIndexText,
  combLogEntry,
  logDate,
  newIndexFrontmatter,
  readCombIndex,
  sameScope,
  withLogEntries,
} from './comb-bundle-files'
import type { CombStoreFolder } from './comb-folders'
import { readCombNoteFile, rewriteCombNote, serializeCombNote } from './comb-note-file'
import {
  listNoteIds,
  noteFileName,
  readStoreFile,
  removeStoreFile,
  storeFileExists,
  storeRoot,
  writeStoreFile,
} from './comb-store-files'

const logger = createLogger('comb')

const INDEX_FILE = 'index.md'
const LOG_FILE = 'log.md'
/** Note files read at once: a store of thousands of notes would open as many files together. */
const NOTE_READ_CONCURRENCY = 32
const WRITE_LOCK = '.comb-write'
/** Another Host's write takes milliseconds; a lock held longer belongs to a stuck process. */
const WRITE_LOCK_WAIT_MS = 10_000

export interface CombStoreContext {
  readonly scope: NoteScope
  readonly folder: CombStoreFolder
  readonly now: number
}

interface StoredNote {
  readonly note: Note
  readonly retired: boolean
}

function scopeName(scope: NoteScope) {
  return scope.kind === 'personal' ? 'Personal notes' : `the notes of ${scope.projectPath}`
}

/** Refuses a folder whose `index.md` says it holds another store's notes. */
async function checkStoreIdentity(root: string, scope: NoteScope) {
  const content = await readStoreFile(root, INDEX_FILE)
  const index = content === null ? null : readCombIndex(content)
  if (index?.kind === 'comb' && !sameScope(index.scope, scope)) {
    throw new MemoryProviderError(
      'unavailable',
      `${root} holds ${scopeName(index.scope)}, not ${scopeName(scope)}; choose a separate folder.`,
    )
  }
}

/** The store's real path, or null for a default folder not written yet. */
async function openStore(context: CombStoreContext, forWrite: boolean) {
  const { folder } = context
  const root = await storeRoot(folder.path, forWrite && !folder.chosen)
  if (root === null && folder.chosen) {
    throw new MemoryProviderError('unavailable', `The notes folder ${folder.path} does not exist.`)
  }
  if (root !== null) await checkStoreIdentity(root, context.scope)
  return root
}

async function readStoredNote(root: string, id: NoteId) {
  try {
    const content = await readStoreFile(root, noteFileName(id))
    const reading = content === null ? null : readCombNoteFile(content, id)
    if (reading?.kind === 'note') return { note: reading.note, retired: reading.retired }
    if (reading?.kind === 'unreadable') {
      logger.warn('Skipped a Comb note it could not read', { root, id, reason: reading.reason })
    }
  } catch (error) {
    logger.warn('Skipped a Comb note it could not open', { root, id, error: String(error) })
  }
  return null
}

async function readStoredNotes(root: string) {
  const ids = await listNoteIds(root)
  const stored = await mapWithConcurrency(ids, NOTE_READ_CONCURRENCY, (id) =>
    readStoredNote(root, id),
  )
  return stored
    .filter((entry): entry is StoredNote => entry !== null)
    .sort(
      (left, right) =>
        left.note.createdAt - right.note.createdAt || left.note.id.localeCompare(right.note.id),
    )
}

/** The store's notes, oldest first, leaving out the ones OKF's `status` retires. */
export async function readCombNotes(context: CombStoreContext) {
  const root = await openStore(context, false)
  if (root === null) return []
  const stored = await readStoredNotes(root)
  return stored.filter((entry) => !entry.retired).map((entry) => entry.note)
}

/**
 * Whether Comb keeps this folder's `index.md` and `log.md`: when its index is Comb's, or when the
 * folder has neither yet, so Comb creates both. A folder with an index or a log of its own, such
 * as a vault, keeps them exactly as they are.
 */
async function ownsBundleFiles(root: string, index: CombIndexReading | null) {
  if (index !== null) return index.kind === 'comb'
  const existing = await Promise.all(
    [INDEX_FILE, LOG_FILE].map((name) => storeFileExists(root, name)),
  )
  return !existing.includes(true)
}

/** Rewrites `index.md` from the note files and adds `changes` to `log.md`, in a folder Comb owns. */
async function updateBundleFiles(
  root: string,
  context: CombStoreContext,
  changes: readonly CombLogChange[],
) {
  const indexContent = await readStoreFile(root, INDEX_FILE)
  const index = indexContent === null ? null : readCombIndex(indexContent)
  if (!(await ownsBundleFiles(root, index))) return
  const frontmatter =
    index?.kind === 'comb' ? index.frontmatter : newIndexFrontmatter(context.scope)
  const notes = (await readStoredNotes(root)).filter((entry) => !entry.retired)
  const indexText = combIndexText(
    frontmatter,
    notes.map((entry) => entry.note),
    context.now,
  )
  if (indexText !== indexContent) await writeStoreFile(root, INDEX_FILE, indexText)
  if (changes.length === 0) return
  const log = await readStoreFile(root, LOG_FILE)
  const entries = changes.map(combLogEntry)
  await writeStoreFile(root, LOG_FILE, withLogEntries(log, logDate(context.now), entries))
}

/**
 * Runs a change to the store under its write lock, then brings its index and log up to date. A
 * change whose lock was lost fails: made again, it would answer what the second run found (no note
 * left to remove), not what the person's request did.
 */
async function changeStore<T>(
  root: string,
  context: CombStoreContext,
  change: () => Promise<{ readonly result: T; readonly changes: readonly CombLogChange[] }>,
) {
  return withProcessFileLock(
    platformPath().join(root, WRITE_LOCK),
    async () => {
      const { result, changes } = await change()
      try {
        await updateBundleFiles(root, context, changes)
      } catch (error) {
        logger.warn('Comb could not update index.md or log.md', { root, error: String(error) })
      }
      return result
    },
    { waitUntilAvailable: true, maxWaitMs: WRITE_LOCK_WAIT_MS },
  ).catch((error: unknown) => {
    if (!(error instanceof ProcessFileLockLostError)) throw error
    throw new MemoryProviderError(
      'unavailable',
      'Another process changed the notes folder while this change was being saved, so it may be lost. Read the notes again, and repeat the change if it is missing.',
      { cause: error },
    )
  })
}

async function writeNote(root: string, note: Note) {
  const name = noteFileName(note.id)
  const existing = await readStoreFile(root, name)
  if (existing === null) {
    await writeStoreFile(root, name, serializeCombNote(note))
    const added: CombLogChange = { kind: 'added', id: note.id }
    return added
  }
  const reading = readCombNoteFile(existing, note.id)
  if (reading.kind !== 'note') {
    throw new MemoryProviderError('invalid', `${name} exists and is not a note Comb can read.`)
  }
  await writeStoreFile(root, name, rewriteCombNote(existing, note))
  const changed: CombLogChange = { kind: 'changed', id: note.id }
  return changed
}

/** Only IDs name files, so a request can never reach a path outside the store. */
async function removeNotes(root: string, ids: readonly NoteId[]) {
  const candidates = [...new Set(ids)].filter(isNoteId)
  const removed = await Promise.all(candidates.map((id) => removeStoreFile(root, noteFileName(id))))
  return candidates.filter((_id, index) => removed[index])
}

/** Saves `note` and removes the notes it replaces; returns the IDs removed. */
export async function saveCombNote(
  context: CombStoreContext,
  note: Note,
  replaces: readonly NoteId[],
) {
  const root = await openStore(context, true)
  if (root === null) throw new MemoryProviderError('unavailable', 'The notes folder is missing.')
  return changeStore(root, context, async () => {
    const written = await writeNote(root, note)
    const removed = await removeNotes(
      root,
      replaces.filter((id) => id !== note.id),
    )
    const replaced = removed.map((id) => ({ kind: 'replaced', id, by: note.id }) as const)
    return { result: removed, changes: [written, ...replaced] }
  })
}

/** Removes notes; returns the IDs the store held. */
export async function deleteCombNotes(context: CombStoreContext, ids: readonly NoteId[]) {
  const root = await openStore(context, false)
  if (root === null) return []
  return changeStore(root, context, async () => {
    const removed = await removeNotes(root, ids)
    const changes = removed.map((id) => ({ kind: 'removed', id }) as const)
    return { result: removed, changes }
  })
}
