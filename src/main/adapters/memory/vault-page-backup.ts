/**
 * The one change the Vault provider makes to a page the user wrote (#622 decision 24): its pin,
 * written in place so the file keeps its mode and creation time. In place truncates the page
 * first, so its path and bytes wait in a synced backup in OpenWaggle's data folder, beside the
 * vault's index and write lock, until the page is written, and a backup a crash or a failed
 * put-back left is put back before the next write, unless the person changed the page since.
 */
import { MemoryProviderError } from '../../ports/memory-provider'
import { fileModifiedMs, isNotFound, withFileSystem } from '../../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { sha256 } from '../platform/hashing'
import { writeFileSynced } from '../platform-file-access'
import { BYTE_ORDER_MARK, pageInside, pageStillThere, regularFile } from './vault-files'

const UTF8_BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf] as const
const LINE_FEED = 0x0a
/**
 * The first line of a page backup starts so, then names the page's path inside the vault, the
 * length of the page's bytes and their SHA-256, separated by spaces.
 */
const BACKUP_HEADER = 'openwaggle-page-backup '
/** A backup's own write goes to this file beside it and is renamed into place once synced. */
const BACKUP_TEMPORARY_SUFFIX = '.tmp'
/**
 * A page modified up to this long after its backup was written was modified by the write that
 * failed; one modified later was changed by the person, so the backup is not put back over it.
 */
const FAILED_WRITE_WINDOW_MS = 60_000

/**
 * Rewrites a page the user wrote in place, through real folders inside the vault: the same file,
 * so its mode, owner and creation time (which orders pinned pages) stay. False when it is gone.
 * A byte order mark the page starts with is kept: `readPageFile` leaves it out of the text.
 *
 * Writing in place truncates the page first, so its path and bytes are written and synced to
 * `backup` (outside the vault, through a temporary file renamed into place, never over a backup
 * already there) before, put back when the write fails, and removed once the page is written. A
 * backup a crash or a failed put-back leaves is put back by `settlePageBackup` before the next
 * write.
 */
export async function rewritePageFile(root: string, path: string, content: string, backup: string) {
  if ((await regularFile(root, path)) === null) return false
  const file = await pageInside(root, path)
  const original = await withFileSystem((fs) => fs.readFile(file))
  await writeBackup(backup, backupBytes(path, original))
  const marked = startsWithByteOrderMark(original) && !content.startsWith(BYTE_ORDER_MARK)
  try {
    await runPlatformEffect(
      writeFileSynced(file, marked ? `${BYTE_ORDER_MARK}${content}` : content, {}),
    )
  } catch (error) {
    await putBackAfterFailedWrite(path, file, original, backup, error)
    throw error
  }
  await removeBackup(backup)
  return true
}

/**
 * Writes the backup to a temporary file, syncs it and renames it into place, so a backup is there
 * only once all of it is; the temporary file goes when the write fails. Never over a backup:
 * `settlePageBackup` runs first under the same lock.
 */
async function writeBackup(backup: string, bytes: Uint8Array) {
  if ((await readBackup(backup)) !== null) {
    throw new MemoryProviderError('unavailable', `A page backup is still at ${backup}.`)
  }
  const temporary = `${backup}${BACKUP_TEMPORARY_SUFFIX}`
  try {
    await runPlatformEffect(writeFileSynced(temporary, bytes, {}))
    await withFileSystem((fs) => fs.rename(temporary, backup))
  } catch (error) {
    await removeBackup(temporary).catch(() => undefined)
    throw error
  }
}

/**
 * After the write to the page failed: puts the original bytes back, or finds them still there (a
 * write that failed before touching the page, such as a read-only page), and removes the backup.
 * Throws naming the backup only when the page may have lost its text; a backup that cannot be
 * removed then is left for the next write to settle, never hiding the write's own error.
 */
async function putBackAfterFailedWrite(
  path: string,
  file: string,
  original: Uint8Array,
  backup: string,
  error: unknown,
) {
  const restored = await runPlatformEffect(writeFileSynced(file, original, {})).then(
    () => true,
    () => false,
  )
  const intact =
    restored ||
    (await withFileSystem((fs) => fs.readFile(file)).then(
      (bytes) => sameBytes(bytes, original),
      () => false,
    ))
  if (!intact) {
    throw new MemoryProviderError(
      'unavailable',
      `${path} could not be rewritten or put back; its earlier text is in ${backup}, which the next change to the vault puts back.`,
      { cause: error },
    )
  }
  await removeBackup(backup).catch(() => undefined)
}

function startsWithByteOrderMark(bytes: Uint8Array) {
  return UTF8_BYTE_ORDER_MARK.every((byte, index) => bytes[index] === byte)
}

/** A backup: one line naming the page and its bytes' length and SHA-256, then the bytes. */
function backupBytes(path: string, original: Uint8Array) {
  const fields = [encodeURIComponent(path), original.length, sha256(original, 'hex')]
  const header = new TextEncoder().encode(`${BACKUP_HEADER}${fields.join(' ')}\n`)
  const bytes = new Uint8Array(header.length + original.length)
  bytes.set(header)
  bytes.set(original, header.length)
  return bytes
}

function decodedPath(encoded: string) {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return null
  }
}

/**
 * The page a backup names and its bytes; null when the backup is not one, or was cut short: its
 * bytes are not the length and SHA-256 its first line gives.
 */
function backupOf(bytes: Uint8Array) {
  const end = bytes.indexOf(LINE_FEED)
  if (end === -1) return null
  const line = new TextDecoder().decode(bytes.subarray(0, end))
  if (!line.startsWith(BACKUP_HEADER)) return null
  const [encodedPath = '', length, hash] = line.slice(BACKUP_HEADER.length).split(' ')
  const path = decodedPath(encodedPath)
  const segments = path?.split('/') ?? []
  if (path === null || segments.some((segment) => segment === '' || segment === '..')) return null
  const original = bytes.subarray(end + 1)
  if (length !== String(original.length) || hash !== sha256(original, 'hex')) return null
  return { path, original }
}

function sameBytes(left: Uint8Array, right: Uint8Array) {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}

async function readBackup(backup: string) {
  try {
    return await withFileSystem((fs) => fs.readFile(backup))
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

/**
 * What became of a backup a write left: `restored` to its page, which differed; `matched`, its
 * page already the same; `gone`, its page no longer there; `kept` under `keptBackup` (a file
 * name in the data folder), its page changed by the person after the failed write; `unreadable`,
 * not a backup or not all of one (a length or SHA-256 that does not match its bytes): its page is
 * left as it is, since a write that did not finish the backup cannot have reached the page.
 */
type SettledPageBackup =
  | { readonly outcome: 'restored' | 'matched' | 'gone'; readonly path: string }
  | { readonly outcome: 'kept'; readonly path: string; readonly keptBackup: string }
  | { readonly outcome: 'unreadable' }

interface LeftBackup {
  readonly path: string
  readonly original: Uint8Array
  /** When the backup was written, just before the write that failed. */
  readonly writtenAt: number
  readonly file: string
}

/**
 * Settles a backup left by a write that could not finish: put back on its page when the page
 * differs and was last modified by that write (within a minute of the backup), and removed. A
 * page the person changed later is left as it is, and the backup is kept under a dated name
 * (`<hash>.page-backup-<UTC time>`) so it no longer stops writes. Null when there is none. A
 * backup whose page cannot be written stays.
 */
export async function settlePageBackup(root: string, backup: string) {
  await removeBackup(`${backup}${BACKUP_TEMPORARY_SUFFIX}`)
  const bytes = await readBackup(backup)
  if (bytes === null) return null
  const left = backupOf(bytes)
  if (left === null) {
    await removeBackup(backup)
    const settled: SettledPageBackup = { outcome: 'unreadable' }
    return settled
  }
  const info = await withFileSystem((fs) => fs.stat(backup))
  const settled = await putBack(root, { ...left, writtenAt: fileModifiedMs(info), file: backup })
  if (settled.outcome !== 'kept') await removeBackup(backup)
  return settled
}

async function putBack(root: string, left: LeftBackup) {
  const { path } = left
  const file = await pageStillThere(root, path)
  if (file === null) return { outcome: 'gone', path } satisfies SettledPageBackup
  if (sameBytes(await withFileSystem((fs) => fs.readFile(file)), left.original)) {
    return { outcome: 'matched', path } satisfies SettledPageBackup
  }
  if (await changedSince(file, left.writtenAt)) {
    const keptBackup = await keptUnderDate(left)
    return { outcome: 'kept', path, keptBackup } satisfies SettledPageBackup
  }
  await runPlatformEffect(writeFileSynced(file, left.original, {}))
  return { outcome: 'restored', path } satisfies SettledPageBackup
}

/** Whether the page was modified after the write that failed: later than a minute after `at`. */
async function changedSince(file: string, at: number) {
  const page = await withFileSystem((fs) => fs.stat(file))
  return fileModifiedMs(page) > at + FAILED_WRITE_WINDOW_MS
}

/** Renames the backup to `<name>-<UTC time it was written>`; returns the new file name. */
async function keptUnderDate(left: LeftBackup) {
  const stamp = new Date(left.writtenAt).toISOString().replaceAll(/[-:]/g, '')
  const kept = `${left.file}-${stamp}`
  await withFileSystem((fs) => fs.rename(left.file, kept))
  return platformPath().basename(kept)
}

function removeBackup(backup: string) {
  return withFileSystem((fs) => fs.remove(backup, { force: true }))
}
