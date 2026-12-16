/**
 * The operating system's own file watcher (ADR 0083): FSEvents, ReadDirectoryChangesW or inotify
 * through Node's `fs.watch`. Effect's FileSystem.watch drops an event that carries no file name,
 * which is how libuv reports a ReadDirectoryChangesW buffer overflow on Windows (which files
 * changed is unknown), and it cannot be told `persistent: false`, so a watch would hold the
 * process open. Everything else about files goes through FileSystem.
 */
import { watch } from 'node:fs'

/** A running watch. */
export interface NativeFileWatch {
  readonly close: () => void
  /** Calls `listener` with each runtime error; the returned function stops it. */
  readonly onError: (listener: (error: Error) => void) => () => void
}

/**
 * Watches `path`, and with `recursive` everything below it, without keeping the process alive.
 * `onEvent` receives the changed entry's name relative to `path`, or null when the watcher lost
 * track of what changed (an overflow). Throws as `fs.watch` does when `path` cannot be watched.
 */
export function watchPathNatively(
  path: string,
  options: { readonly recursive: boolean },
  onEvent: (name: string | null) => void,
) {
  const watcher = watch(path, { recursive: options.recursive, persistent: false }, (_event, name) =>
    onEvent(typeof name === 'string' ? name : null),
  )
  const running: NativeFileWatch = {
    close: () => watcher.close(),
    onError: (listener) => {
      watcher.on('error', listener)
      return () => {
        watcher.removeListener('error', listener)
      }
    },
  }
  return running
}
