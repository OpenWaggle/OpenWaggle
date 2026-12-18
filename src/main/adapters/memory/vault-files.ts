/**
 * The Vault provider's file access (#622 decision 24). The vault is the user's folder: it is never
 * created, and one that is missing, not a folder or unreadable makes the provider unavailable. A
 * walk reads every Markdown page except in hidden folders (Obsidian's `.obsidian/` and `.trash/`
 * among them) and folders the user left out, and follows no symbolic link, so nothing outside the
 * vault is read. Writes and removals touch only regular files reached through real folders inside
 * the vault; a write goes to a hidden temporary file that is synced and renamed into place.
 */
import { MemoryProviderError } from '../../ports/memory-provider'
import {
  failureMessage,
  fileCreatedMs,
  fileModifiedMs,
  fileSizeBytes,
  isNotFound,
  withFileSystem,
} from '../../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import { readFileText, writeFileSynced } from '../platform-file-access'
import { isFolderLeftOut, type VaultLayout } from './vault-layout'
import { isPageFile } from './vault-page-names'

/** Files examined at once on a walk. */
const STAT_CONCURRENCY = 32
/** A page larger than this is not read: far above any note, and a sign of an export or a dump. */
export const VAULT_PAGE_MAX_BYTES = 2 * 1_048_576

const BYTE_ORDER_MARK = '\uFEFF'
const UTF8_BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf] as const

/** One page a walk found, by its path inside the vault. */
export interface VaultFileStat {
  readonly path: string
  readonly modifiedAt: number
  readonly createdAt: number
  readonly size: number
}

function unavailable(message: string, cause?: unknown) {
  return new MemoryProviderError(
    'unavailable',
    message,
    cause === undefined ? undefined : { cause },
  )
}

/** The vault's real path; unavailable when it is not chosen, missing or not a folder. */
export async function openVaultRoot(folder: string | null) {
  if (folder === null) throw unavailable('No vault folder is chosen in Settings > Memory.')
  if (!platformPath().isAbsolute(folder)) {
    throw unavailable(`The vault folder ${JSON.stringify(folder)} is not a full path.`)
  }
  try {
    const info = await withFileSystem((fs) => fs.stat(folder))
    if (info.type !== 'Directory') throw unavailable(`The vault ${folder} is not a folder.`)
    await withFileSystem((fs) => fs.readDirectory(folder))
    return await runPlatformEffect(realPathAsStored(folder))
  } catch (error) {
    if (error instanceof MemoryProviderError) throw error
    if (isNotFound(error)) throw unavailable(`The vault folder ${folder} does not exist.`, error)
    throw unavailable(`The vault ${folder} cannot be read: ${failureMessage(error)}`, error)
  }
}

function absolute(root: string, relative: string) {
  return platformPath().join(root, ...relative.split('/'))
}

function joined(folder: string, name: string) {
  return folder ? `${folder}/${name}` : name
}

async function statPage(root: string, path: string) {
  const info = await withFileSystem((fs) => fs.stat(absolute(root, path)))
  const stat: VaultFileStat = {
    path,
    modifiedAt: fileModifiedMs(info),
    createdAt: fileCreatedMs(info),
    size: fileSizeBytes(info),
  }
  return stat
}

/** Every page of the vault the layout lets in, by path inside it; links are not followed. */
export async function walkVault(root: string, layout: VaultLayout) {
  const pages: string[] = []
  const folders = ['']
  while (folders.length > 0) {
    const folder = folders.pop() ?? ''
    const entries = await withFileSystem((fs) => fs.readDirectoryEntries(absolute(root, folder)))
    for (const entry of entries) {
      const path = joined(folder, entry.name)
      if (entry.type === 'Directory' && !isFolderLeftOut(layout, path)) folders.push(path)
      if (entry.type === 'File' && isPageFile(entry.name)) pages.push(path)
    }
  }
  const stats = await mapWithConcurrency(pages, STAT_CONCURRENCY, (path) =>
    statPage(root, path).catch((error: unknown) => {
      if (isNotFound(error)) return null
      throw error
    }),
  )
  return stats.filter((stat): stat is VaultFileStat => stat !== null)
}

/** A regular file at `path`, not a link; null when nothing is there. */
async function regularFile(root: string, path: string) {
  try {
    const info = await withFileSystem((fs) => fs.lstat(absolute(root, path)))
    if (info.type !== 'File') throw new Error(`${path} is not a regular file in the vault.`)
    return info
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

/**
 * A page's text; null when it is gone or too large to be a page. A leading byte order mark is left
 * out, since a header is found only at the very start; `rewritePageFile` puts it back.
 */
export async function readPageFile(root: string, path: string) {
  const info = await regularFile(root, path)
  if (info === null || Number(info.size) > VAULT_PAGE_MAX_BYTES) return null
  const text = await readFileText(absolute(root, path))
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text
}

/** Whether `target` is `root` or below it, compared by path segment, so `..notes` is inside. */
function isInside(root: string, target: string) {
  const path = platformPath()
  const relative = path.relative(root, target)
  const leaves = relative === '..' || relative.startsWith(`..${path.sep}`)
  return !leaves && !path.isAbsolute(relative)
}

async function exists(path: string) {
  try {
    await withFileSystem((fs) => fs.lstat(path))
    return true
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}

function outside(root: string, folder: string) {
  return new MemoryProviderError('unavailable', `${folder} leads outside the vault ${root}.`)
}

/**
 * The real folder `folder` names, refused when a link takes it out of the vault. The deepest part
 * that exists is resolved and checked first, and only then is the rest made, one folder at a time
 * below it, so a linked folder on the way never gets a folder made outside the vault.
 */
async function realFolderInside(root: string, folder: string) {
  const segments = folder === '' ? [] : folder.split('/')
  let existing = segments.length
  while (existing > 0 && !(await exists(absolute(root, segments.slice(0, existing).join('/'))))) {
    existing -= 1
  }
  let real = await runPlatformEffect(
    realPathAsStored(absolute(root, segments.slice(0, existing).join('/'))),
  )
  if (!isInside(root, real)) throw outside(root, folder)
  for (const segment of segments.slice(existing)) {
    real = platformPath().join(real, segment)
    const made = real
    await withFileSystem((fs) => fs.makeDirectory(made))
  }
  return real
}

/** The file names in a folder of the vault, none when it does not exist. */
export async function folderFileNames(root: string, folder: string) {
  try {
    const entries = await withFileSystem((fs) => fs.readDirectoryEntries(absolute(root, folder)))
    return entries.map((entry) => entry.name)
  } catch (error) {
    if (isNotFound(error)) return []
    throw error
  }
}

/** Writes a page through a hidden temporary file beside it, synced, then renamed into place. */
export async function writePageFile(root: string, path: string, content: string) {
  const slash = path.lastIndexOf('/')
  const folder = await realFolderInside(root, slash === -1 ? '' : path.slice(0, slash))
  const name = path.slice(slash + 1)
  await regularFile(root, path)
  const target = platformPath().join(folder, name)
  const temporary = platformPath().join(folder, `.${name}.${globalThis.crypto.randomUUID()}.tmp`)
  try {
    await runPlatformEffect(writeFileSynced(temporary, content, {}))
    await withFileSystem((fs) => fs.rename(temporary, target))
  } catch (error) {
    await withFileSystem((fs) => fs.remove(temporary, { force: true })).catch(() => undefined)
    throw error
  }
}

/**
 * Rewrites a page the user wrote in place, through real folders inside the vault: the same file,
 * so its mode, owner and creation time (which orders pinned pages) stay. False when it is gone.
 *
 * A byte order mark the page starts with is kept: `readPageFile` leaves it out of the text.
 * Writing in place truncates the page first, so its bytes are written and synced to `backup`
 * (outside the vault) before, put back when the write fails, and removed once the page is
 * written. A backup that cannot be put back stays, so the page can still be recovered from it.
 */
export async function rewritePageFile(root: string, path: string, content: string, backup: string) {
  if ((await regularFile(root, path)) === null) return false
  const folder = absolute(root, path.slice(0, Math.max(0, path.lastIndexOf('/'))))
  if (!isInside(root, await runPlatformEffect(realPathAsStored(folder)))) throw outside(root, path)
  const file = absolute(root, path)
  const original = await withFileSystem((fs) => fs.readFile(file))
  await runPlatformEffect(writeFileSynced(backup, original, {}))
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
      throw unavailable(
        `${path} could not be rewritten or put back; its earlier text is in ${backup}.`,
        error,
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

function removeBackup(backup: string) {
  return withFileSystem((fs) => fs.remove(backup, { force: true }))
}

/** Removes a page reached through real folders inside the vault; false when it was already gone. */
export async function removePageFile(root: string, path: string) {
  if ((await regularFile(root, path)) === null) return false
  const folder = absolute(root, path.slice(0, Math.max(0, path.lastIndexOf('/'))))
  if (!isInside(root, await runPlatformEffect(realPathAsStored(folder)))) throw outside(root, path)
  try {
    await withFileSystem((fs) => fs.remove(absolute(root, path)))
    return true
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}
