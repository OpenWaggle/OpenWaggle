/**
 * The real path of a folder the person picked, resolved by the Session Host on its own disk
 * (ADR 0079). The folder dialog stays in the window.
 */
import fs from 'node:fs/promises'
import * as Effect from 'effect/Effect'
import { requiredHostUiString } from './host-ui-operation-validation'

/**
 * The picked path through any symlink, so later project-model reads, writes and removals all key
 * the same identity. A path that cannot be resolved is kept as picked, as the window always did.
 */
export function canonicalizeProjectPathOperation(rawPickedPath: unknown) {
  return Effect.gen(function* () {
    const pickedPath = yield* requiredHostUiString(rawPickedPath, 'Picked path')
    return yield* Effect.promise(() => fs.realpath(pickedPath).catch(() => pickedPath))
  })
}
