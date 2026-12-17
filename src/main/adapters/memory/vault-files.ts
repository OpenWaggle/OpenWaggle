/**
 * The Vault provider's file access (#622 decision 24). The vault is the user's folder: it is never
 * created, and one that is missing, not a folder or unreadable makes the provider unavailable. A
 * walk reads every Markdown page except in hidden folders (Obsidian's `.obsidian/` and `.trash/`
 * among them) and folders the user left out, and follows no symbolic link, so nothing outside the
 * vault is read. Writes and removals touch only regular files reached through real folders inside
 * the vault; a write goes to a hidden temporary file that is synced and renamed into place.
 */
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { MemoryProviderError } from '../../ports/memory-provider'
import { failureMessage, isNotFound, withFileSystem } from '../../platform/platform-file-errors'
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
  const modifiedAt = Option.getOrElse(info.mtime, () => new Date(0)).getTime()
  const stat: VaultFileStat = {
    path,
    modifiedAt,
    createdAt: Option.match(info.birthtime, {
      onNone: () => modifiedAt,
      onSome: (date) => date.getTime() || modifiedAt,
    }),
    size: Number(info.size),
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

/** A page's text; null when it is gone or too large to be a page. */
export async function readPageFile(root: string, path: string) {
  const info = await regularFile(root, path)
  if (info === null || Number(info.size) > VAULT_PAGE_MAX_BYTES) return null
  return readFileText(absolute(root, path))
}

function isInside(root: string, target: string) {
  const relative = platformPath().relative(root, target)
  return relative === '' || (!relative.startsWith('..') && !platformPath().isAbsolute(relative))
}

/** The real folder `folder` names, made when missing, refused when a link takes it out of the vault. */
async function realFolderInside(root: string, folder: string) {
  const target = absolute(root, folder)
  await withFileSystem((fs) => fs.makeDirectory(target, { recursive: true }))
  const real = await runPlatformEffect(realPathAsStored(target))
  if (!isInside(root, real)) {
    throw new MemoryProviderError('unavailable', `${folder} leads outside the vault ${root}.`)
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
  await withFileSystem((fs) =>
    writeFileSynced(temporary, content, {}).pipe(
      Effect.andThen(fs.rename(temporary, target)),
      Effect.onError(() => Effect.ignore(fs.remove(temporary, { force: true }))),
    ),
  )
}

/** Removes a page reached through real folders inside the vault; false when it was already gone. */
export async function removePageFile(root: string, path: string) {
  if ((await regularFile(root, path)) === null) return false
  const folder = absolute(root, path.slice(0, Math.max(0, path.lastIndexOf('/'))))
  if (!isInside(root, await runPlatformEffect(realPathAsStored(folder)))) {
    throw new MemoryProviderError('unavailable', `${path} leads outside the vault ${root}.`)
  }
  try {
    await withFileSystem((fs) => fs.remove(absolute(root, path)))
    return true
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}
