/**
 * Files a kernel lock is taken on (ADR 0089, ADR 0095): opened without following a link, and kept
 * as a descriptor that is handed to a child (`flock`) as one of its stdio. The lock belongs to this
 * open file until it closes. Effect's FileSystem never shows a file's descriptor.
 */
import { constants } from 'node:fs'
import fs from 'node:fs/promises'

/** An open lock file; closing it lets go of any lock taken on it. */
export interface LockFileHandle {
  readonly descriptor: number
  readonly close: () => Promise<void>
}

function lockFileHandle(handle: fs.FileHandle) {
  const opened: LockFileHandle = { descriptor: handle.fd, close: () => handle.close() }
  return opened
}

/** Opens `path` to append, creating it with `mode` (the umask applies) when it is missing. */
export async function openLockFile(path: string, mode: number) {
  const flags =
    constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0)
  return lockFileHandle(await fs.open(path, flags, mode))
}

/** Opens an existing `path` to read only, to try a lock without creating anything. */
export async function openExistingLockFile(path: string) {
  return lockFileHandle(await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)))
}
