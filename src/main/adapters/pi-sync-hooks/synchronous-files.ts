/**
 * File access for Pi's synchronous hooks (ADR 0089): Pi calls a `SettingsStorage`, an
 * `extensionsOverride` or `/mcp`'s config edit synchronously and uses the answer before it awaits
 * anything, and FileSystem has no synchronous operation. Only those hooks use this; everything
 * else in the code that has one goes through FileSystem. Its API names no caller.
 */
import {
  accessSync,
  chmodSync,
  constants,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs'
import { isNodeError } from '@shared/utils/node-error'
import { platformPath } from '../../platform/platform-services'

/** `st_mode` modulo this is the permission bits. */
const PERMISSION_MODULUS = 0o1000

/** A file's text, read as UTF-8. */
export function readTextFileSync(filePath: string) {
  return readFileSync(filePath, 'utf8')
}

/** A file's text, or undefined when there is no file there; any other failure throws. */
export function readTextFileIfPresentSync(filePath: string) {
  try {
    return readTextFileSync(filePath)
  } catch (error) {
    if (isNodeError(error, 'ENOENT') || isNodeError(error, 'ENOTDIR')) return undefined
    throw error
  }
}

/** Whether the path resolves to something, through any links. */
export function pathExistsSync(filePath: string) {
  return existsSync(filePath)
}

/**
 * What is at the path itself, a link not followed: nothing, a symbolic link, or anything else.
 * With `pathExistsSync`, it tells a dangling link (a link whose target is missing) from a path
 * where there is nothing.
 */
export function entryKindSync(filePath: string) {
  try {
    return lstatSync(filePath).isSymbolicLink() ? ('symbolic-link' as const) : ('other' as const)
  } catch (error) {
    if (isNodeError(error, 'ENOENT') || isNodeError(error, 'ENOTDIR')) return 'none' as const
    throw error
  }
}

/**
 * The real path, each name in the letter case the file system stores: what `process.cwd()`
 * reports in that folder, and what Effect's `realPath`, which keeps the typed case on a
 * case-insensitive volume, does not.
 */
export function realPathSync(filePath: string) {
  return realpathSync.native(filePath)
}

/** The file a write through `filePath` replaces, so a link, even a dangling one, stays a link. */
function writeTarget(filePath: string) {
  try {
    return realPathSync(filePath)
  } catch {
    try {
      if (!lstatSync(filePath).isSymbolicLink()) return filePath
      const path = platformPath()
      return path.resolve(path.dirname(filePath), readlinkSync(filePath))
    } catch {
      return filePath
    }
  }
}

function writeAll(descriptor: number, bytes: Uint8Array) {
  let written = 0
  while (written < bytes.byteLength) {
    written += writeSync(descriptor, bytes, written, bytes.byteLength - written)
  }
}

export interface AtomicWriteOptions {
  /** Permission bits of a file that does not exist yet; the umask applies when not given. */
  readonly newFileMode?: number
  /** Permission bits the file gets whether it exists or not, in place of the ones it had. */
  readonly mode?: number
}

/**
 * Replaces a file's content all at once: a reader sees the old content or the new, never part of
 * either. It writes and syncs a temporary file beside the file, keeps the file's permission bits,
 * and renames it over the file, creating the folder first. Through a link it replaces the file
 * the link points to. A file the process may not write is refused, as writing it in place would
 * be, though the rename alone would replace it.
 */
export function writeFileAtomicallySync(
  filePath: string,
  content: string | Uint8Array,
  options: AtomicWriteOptions = {},
) {
  const target = writeTarget(filePath)
  mkdirSync(platformPath().dirname(target), { recursive: true })
  const exists = pathExistsSync(target)
  if (exists) accessSync(target, constants.W_OK)
  const mode =
    options.mode ?? (exists ? statSync(target).mode % PERMISSION_MODULUS : options.newFileMode)
  const temporaryPath = `${target}.${globalThis.crypto.randomUUID()}.tmp`
  try {
    const descriptor = openSync(temporaryPath, 'wx', mode)
    try {
      writeAll(
        descriptor,
        typeof content === 'string' ? new TextEncoder().encode(content) : content,
      )
      fsyncSync(descriptor)
    } finally {
      closeSync(descriptor)
    }
    // The umask applies to `mode` above; a group-writable file must stay group-writable.
    if (mode !== undefined) chmodSync(temporaryPath, mode)
    renameSync(temporaryPath, target)
  } catch (error) {
    rmSync(temporaryPath, { force: true })
    throw error
  }
}
