import { platformPath } from '../../platform/platform-services'
import { runGit } from './run-git'
import {
  checkoutTop,
  EXECUTABLE_MODE,
  hashFiles,
  PLAIN_MODE,
  SYMLINK_MODE,
} from './workspace-handoff-tree-files'
import { withFileSystem } from '../../platform/platform-file-errors'

/*
 * What a path of a checkout holds on disk, in the terms a tree names a file in: its mode (a plain
 * file, an executable one, a symbolic link) and its object. A file Git is told not to look at
 * can differ from the index in any of them, and no Git command says so.
 */

const SHA256_HEX_LENGTH = 64
const EXECUTABLE_BY_OWNER = 0o100

/** A regular file or a symbolic link on disk. */
export interface DiskEntry {
  /** As a tree names it; null for a regular file in a checkout that does not track modes. */
  readonly mode: string | null
  /** The object of its bytes as they are; for a link, of its text. */
  readonly raw: string
  /** The object Git stores for it: its bytes through the checkout's filters, or a link's text. */
  readonly stored: string
  /**
   * A regular file in a checkout that makes no symbolic links (`core.symlinks` off): Git writes
   * a link there as a file that holds the link's text, and reads such a file as the link
   * wherever its index names one.
   */
  readonly mayStandForLink: boolean
}

const HEX_RADIX = 16
const HEX_DIGITS_PER_BYTE = 2

/**
 * The object a symbolic link's text is, in the hash the object `like` is in. Git names an object
 * by the digest of its header and bytes; the runtime's Web Crypto takes SHA-1 as well as SHA-256.
 */
export async function linkObject(text: string, like: string) {
  const encoder = new TextEncoder()
  const bytes = encoder.encode(text)
  const header = encoder.encode(`blob ${String(bytes.length)}\0`)
  const object = new Uint8Array(header.length + bytes.length)
  object.set(header)
  object.set(bytes, header.length)
  const algorithm = like.length === SHA256_HEX_LENGTH ? 'SHA-256' : 'SHA-1'
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest(algorithm, object))
  return Array.from(digest, (byte) =>
    byte.toString(HEX_RADIX).padStart(HEX_DIGITS_PER_BYTE, '0'),
  ).join('')
}

/** Whether what is on disk is, as Git reads it, of the mode `wanted` that a tree names. */
export function isMode(found: Pick<DiskEntry, 'mode' | 'mayStandForLink'>, wanted: string) {
  if (wanted === SYMLINK_MODE) return found.mode === SYMLINK_MODE || found.mayStandForLink
  return found.mode === null || found.mode === wanted
}

/**
 * The object of what is on disk as a checkout writes a path of the mode `wanted`. A link's text
 * goes through no filter and no line-ending rule, and neither does the plain file that stands
 * for a link in a checkout that makes none: Git writes that file with the link's text as it is.
 */
export function objectAs(found: Pick<DiskEntry, 'raw' | 'stored'>, wanted: string) {
  return wanted === SYMLINK_MODE ? found.raw : found.stored
}

/** Whether a setting of the checkout that is on unless it says otherwise is on. */
async function isOn(workingPath: string, setting: string) {
  const read = await runGit(workingPath, ['config', '--type=bool', '--get', setting])
  return !(read.code === 0 && read.stdout.trim() === 'false')
}

/** Whether the checkout makes symbolic links (`core.symlinks`), or files that stand for them. */
export function makesLinks(workingPath: string) {
  return isOn(workingPath, 'core.symlinks')
}

/** Whether the checkout reads a file's executable bit from disk (`core.fileMode`). */
export function readsModes(workingPath: string) {
  return isOn(workingPath, 'core.fileMode')
}

/** One file whose name `hash-object --stdin-paths` cannot take: named as an argument instead. */
async function hashByName(top: string, name: string, raw: boolean) {
  const hashed = await runGit(top, ['hash-object', ...(raw ? ['--no-filters'] : []), '--', name])
  if (hashed.code !== 0) throw new Error(`Reading a file's bytes failed: ${hashed.stderr.trim()}`)
  return hashed.stdout.trim()
}

async function hashEach(top: string, names: readonly string[], raw: boolean) {
  const plain = names.filter((name) => !name.includes('\n'))
  const hashed = await hashFiles(top, plain, { raw })
  const odd = names.filter((name) => name.includes('\n'))
  const others = await Promise.all(odd.map((name) => hashByName(top, name, raw)))
  return new Map([
    ...plain.map((name, index) => [name, hashed[index] ?? ''] as const),
    ...odd.map((name, index) => [name, others[index] ?? ''] as const),
  ])
}

/**
 * What each of `paths`, from the checkout's top, holds on disk, in order: a file or a link, null
 * where nothing is, and `other` for anything else, such as a folder. `like` is any object of the
 * repository.
 */
export async function diskEntries(workingPath: string, paths: readonly string[], like: string) {
  if (paths.length === 0) return []
  const [top, modes, links] = await Promise.all([
    checkoutTop(workingPath),
    readsModes(workingPath),
    makesLinks(workingPath),
  ])
  const stats = await Promise.all(
    paths.map((name) =>
      withFileSystem((fs) => fs.lstat(platformPath().join(top, name))).catch(() => null),
    ),
  )
  const files = paths.filter((_name, index) => stats[index]?.type === 'File')
  const [raw, stored] = await Promise.all([hashEach(top, files, true), hashEach(top, files, false)])
  return Promise.all(
    paths.map(async (name, index) => {
      const found = stats[index]
      if (!found) return null
      if (found.type === 'SymbolicLink') {
        const text = await withFileSystem((fs) => fs.readLink(platformPath().join(top, name)))
        const object = await linkObject(text, like)
        return {
          mode: SYMLINK_MODE,
          raw: object,
          stored: object,
          mayStandForLink: false,
        } satisfies DiskEntry
      }
      if (found.type !== 'File') return 'other'
      const executable = (found.mode & EXECUTABLE_BY_OWNER) !== 0
      const entry: DiskEntry = {
        mode: modes ? (executable ? EXECUTABLE_MODE : PLAIN_MODE) : null,
        raw: raw.get(name) ?? '',
        stored: stored.get(name) ?? '',
        mayStandForLink: !links,
      }
      return entry
    }),
  )
}
