/**
 * The real path of a folder the person picked, resolved by the Session Host on its own disk
 * (ADR 0079). The folder dialog stays in the window.
 */
import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import { PlatformServicesLive } from '../platform/platform-services'
import { invalidHostUiInput, requiredHostUiString } from './host-ui-operation-validation'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'

/**
 * The picked path through any symlink, so later project-model reads, writes and removals all key
 * the same identity. A path that cannot be resolved is kept as picked, as the window always did.
 * A relative path is refused: it would resolve against the Host's own working folder.
 */
export function canonicalizeProjectPathOperation(rawPickedPath: unknown) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const pickedPath = yield* requiredHostUiString(rawPickedPath, 'Picked path')
    if (!path.isAbsolute(pickedPath)) {
      return yield* invalidHostUiInput('Picked path must be absolute.')
    }
    return yield* realPathAsStored(pickedPath).pipe(Effect.orElseSucceed(() => pickedPath))
  }).pipe(Effect.provide(PlatformServicesLive))
}
