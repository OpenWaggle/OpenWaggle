/**
 * Durable synchronous writes that must land before returning or at exit (ADR 0083). A
 * `process.on('exit')` listener, or one the app runs as it quits, cannot wait for an asynchronous
 * operation, nor can a change that must be on disk before its call returns (the Usage statistics
 * Setting, ADR 0045); Effect's FileSystem has no synchronous operation, so these write with Node's
 * synchronous file system. Every other read and write goes through FileSystem.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { platformPath } from '../../platform/platform-services'

export interface SyncWriteOptions {
  /** Written and synced first, then renamed over the file; removed when the write fails. */
  readonly temporaryPath: string
  /** The new file's mode (umask applies). */
  readonly mode?: number
}

/**
 * Replaces `filePath` with `text` now and durably: its folder is created, the text is written to
 * the temporary file and synced to disk, and the temporary file is renamed over `filePath`, so a
 * crash leaves the previous file or the new one. Throws when it cannot be written.
 */
export function replaceFileSync(filePath: string, text: string, options: SyncWriteOptions) {
  try {
    mkdirSync(platformPath().dirname(filePath), { recursive: true })
    const descriptor = openSync(options.temporaryPath, 'w', options.mode)
    try {
      writeSync(descriptor, text, null, 'utf8')
      fsyncSync(descriptor)
    } finally {
      closeSync(descriptor)
    }
    renameSync(options.temporaryPath, filePath)
  } catch (error) {
    removeFileSync(options.temporaryPath)
    throw error
  }
}

/** Removes `filePath` now; nothing there, or a file that cannot be removed, is left as it is. */
export function removeFileSync(filePath: string) {
  try {
    rmSync(filePath, { force: true })
    return true
  } catch {
    return false
  }
}
