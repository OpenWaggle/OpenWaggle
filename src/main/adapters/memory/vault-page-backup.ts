/**
 * The one change the Vault provider makes to a page the user wrote (#622 decision 24): its pin,
 * written in place so the file keeps its mode and creation time. In place truncates the page
 * first, so its path and bytes wait in a synced backup in OpenWaggle's data folder, beside the
 * vault's index and write lock, until the page is written, and a backup a crash or a failed
 * put-back left is put back before the next write.
 */
import { MemoryProviderError } from '../../ports/memory-provider'
import { isNotFound, withFileSystem } from '../../platform/platform-file-errors'
import { runPlatformEffect } from '../../platform/platform-services'
import { writeFileSynced } from '../platform-file-access'
import { BYTE_ORDER_MARK, pageInside, pageStillThere, regularFile } from './vault-files'

const UTF8_BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf] as const
const LINE_FEED = 0x0a
/** The first line of a page backup, before the page's path inside the vault. */
const BACKUP_HEADER = 'openwaggle-page-backup '

/**
 * Rewrites a page the user wrote in place, through real folders inside the vault: the same file,
 * so its mode, owner and creation time (which orders pinned pages) stay. False when it is gone.
 * A byte order mark the page starts with is kept: `readPageFile` leaves it out of the text.
 *
 * Writing in place truncates the page first, so its path and bytes are written and synced to
 * `backup` (outside the vault, never over a backup already there) before, put back when the write
 * fails, and removed once the page is written. A backup a crash or a failed put-back leaves is put
 * back by `settlePageBackup` before the next write.
 */
export async function rewritePageFile(root: string, path: string, content: string, backup: string) {
  if ((await regularFile(root, path)) === null) return false
  const file = await pageInside(root, path)
  const original = await withFileSystem((fs) => fs.readFile(file))
  await runPlatformEffect(writeFileSynced(backup, backupBytes(path, original), { exclusive: true }))
  const marked = startsWithByteOrderMark(original) && !content.startsWith(BYTE_ORDER_MARK)
  try {
    await runPlatformEffect(
      writeFileSynced(file, marked ? `${BYTE_ORDER_MARK}${content}` : content, {}),
    )
  } catch (error) {
    const restored = await runPlatformEffect(writeFileSynced(file, original, {})).then(
      () => true,
      () => false,
    )
    if (!restored) {
      throw new MemoryProviderError(
        'unavailable',
        `${path} could not be rewritten or put back; its earlier text is in ${backup}, which the next change to the vault puts back.`,
        { cause: error },
      )
    }
    await removeBackup(backup)
    throw error
  }
  await removeBackup(backup)
  return true
}

function startsWithByteOrderMark(bytes: Uint8Array) {
  return UTF8_BYTE_ORDER_MARK.every((byte, index) => bytes[index] === byte)
}

/** A backup: one line naming the page by its path inside the vault, then the page's bytes. */
function backupBytes(path: string, original: Uint8Array) {
  const header = new TextEncoder().encode(`${BACKUP_HEADER}${encodeURIComponent(path)}\n`)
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

/** The page a backup names and its bytes; null when the backup was cut short or is not one. */
function backupOf(bytes: Uint8Array) {
  const end = bytes.indexOf(LINE_FEED)
  if (end === -1) return null
  const line = new TextDecoder().decode(bytes.subarray(0, end))
  if (!line.startsWith(BACKUP_HEADER)) return null
  const path = decodedPath(line.slice(BACKUP_HEADER.length))
  const segments = path?.split('/') ?? []
  if (path === null || segments.some((segment) => segment === '' || segment === '..')) return null
  return { path, original: bytes.subarray(end + 1) }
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
 * page already the same; `gone`, its page no longer there; `unreadable`, cut short while it was
 * written, before its page was touched.
 */
type SettledPageBackup =
  | { readonly outcome: 'restored' | 'matched' | 'gone'; readonly path: string }
  | { readonly outcome: 'unreadable' }

/**
 * Puts a backup left by a write that could not finish back on its page when the page differs,
 * then removes it; null when there is none. A backup whose page cannot be written stays.
 */
export async function settlePageBackup(root: string, backup: string) {
  const bytes = await readBackup(backup)
  if (bytes === null) return null
  const left = backupOf(bytes)
  const settled: SettledPageBackup =
    left === null ? { outcome: 'unreadable' } : await putBack(root, left)
  await removeBackup(backup)
  return settled
}

async function putBack(
  root: string,
  left: { readonly path: string; readonly original: Uint8Array },
) {
  const { path } = left
  const file = await pageStillThere(root, path)
  if (file === null) return { outcome: 'gone' as const, path }
  if (sameBytes(await withFileSystem((fs) => fs.readFile(file)), left.original)) {
    return { outcome: 'matched' as const, path }
  }
  await runPlatformEffect(writeFileSynced(file, left.original, {}))
  return { outcome: 'restored' as const, path }
}

function removeBackup(backup: string) {
  return withFileSystem((fs) => fs.remove(backup, { force: true }))
}
