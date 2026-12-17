import { readFile } from 'node:fs/promises'
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import {
  fileSystemFailure,
  installFileSystemOverrides,
} from '../../../test-support/platform-file-system'

/** A file system without hard links, as some network, FAT and FUSE file systems are. */
export const refuseLinks = {
  link: (from: string) =>
    Effect.fail(fileSystemFailure('PermissionDenied', 'link', { path: from, code: 'EPERM' })),
} satisfies Partial<FileSystem.FileSystem>

/**
 * Installs a file system without hard links that reads `target` half way through every file
 * write, as a reader, or a crash, at that moment would find it: each read is the file's text, or
 * undefined when there is no file.
 */
export function readTargetHalfWayThroughWrites(target: string) {
  const seen: (string | undefined)[] = []
  const readTarget = Effect.promise(() =>
    readFile(target, 'utf8').then(
      (text) => void seen.push(text),
      () => void seen.push(undefined),
    ),
  )
  const installed = installFileSystemOverrides((node) => ({
    ...refuseLinks,
    open: (filePath, options) =>
      Effect.map(node.open(filePath, options), (file) => {
        const writeAll = (bytes: Uint8Array) => {
          const half = Math.ceil(bytes.byteLength / 2)
          return file
            .writeAll(bytes.subarray(0, half))
            .pipe(Effect.andThen(readTarget), Effect.andThen(file.writeAll(bytes.subarray(half))))
        }
        // The file's other members, its methods included, stay the file's own.
        return new Proxy(file, {
          get: (proxied, property) => {
            if (property === 'writeAll') return writeAll
            const value: unknown = Reflect.get(proxied, property, proxied)
            return typeof value === 'function' ? value.bind(proxied) : value
          },
        })
      }),
  }))
  return { seen, restore: installed.restore }
}
