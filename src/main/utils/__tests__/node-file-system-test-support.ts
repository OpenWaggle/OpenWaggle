import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as PlatformError from 'effect/PlatformError'
import {
  installFileSystemOverrides,
  nodePlatformServices,
} from '../../test-support/platform-file-system'

/** Node's own FileSystem service, for an override that holds or fails a call and then passes it on. */
export function nodeFileSystem() {
  return Context.get(nodePlatformServices(), FileSystem.FileSystem)
}

/** The failure FileSystem `method` answers for `target` when the system refuses it. */
export function systemFailure(
  tag: PlatformError.SystemErrorTag,
  method: string,
  target: string,
  description?: string,
) {
  return Effect.fail(
    PlatformError.systemError({
      _tag: tag,
      module: 'FileSystem',
      method,
      pathOrDescriptor: target,
      description,
    }),
  )
}

/**
 * Installs Node's file system with each `remove` waiting for `before(target)` first, so a test
 * can hold a removal open. `restore` puts Node's own back.
 */
export function holdRemovals(before: (target: string) => Promise<void>) {
  const node = nodeFileSystem()
  return installFileSystemOverrides({
    remove: (target, options) =>
      Effect.promise(() => before(target)).pipe(Effect.andThen(node.remove(target, options))),
  })
}
