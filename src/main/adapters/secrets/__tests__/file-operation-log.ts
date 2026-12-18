import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import { installFileSystemOverrides } from '../../../test-support/platform-file-system'

/**
 * Installs Node's platform services with the file operations that decide durability logged in
 * order: a file synced to disk, and one renamed or linked into place. A durable write syncs its
 * temporary file before it places it.
 */
export function logFileOperations() {
  const operations: string[] = []
  const installed = installFileSystemOverrides((node: FileSystem.FileSystem) => ({
    open: (filePath, options) =>
      Effect.map(node.open(filePath, options), (file) => {
        const sync = Effect.tap(file.sync, () =>
          Effect.sync(() => operations.push(`sync ${filePath}`)),
        )
        // The file's other members, its methods included, stay the file's own.
        return new Proxy(file, {
          get: (target, property) => {
            if (property === 'sync') return sync
            const value: unknown = Reflect.get(target, property, target)
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
      }),
    rename: (from, to) =>
      Effect.tap(node.rename(from, to), () => Effect.sync(() => operations.push(`rename ${from}`))),
    link: (from, to) =>
      Effect.tap(node.link(from, to), () => Effect.sync(() => operations.push(`link ${from}`))),
  }))
  return { operations, restore: installed.restore }
}

/** Whether each file placed was synced first. */
export function placedOnlyAfterSync(operations: readonly string[]) {
  const placed = operations.filter((operation) => !operation.startsWith('sync '))
  return (
    placed.length > 0 &&
    placed.every((operation) => {
      const file = operation.slice(operation.indexOf(' ') + 1)
      const syncedAt = operations.indexOf(`sync ${file}`)
      return syncedAt !== -1 && syncedAt < operations.indexOf(operation)
    })
  )
}
