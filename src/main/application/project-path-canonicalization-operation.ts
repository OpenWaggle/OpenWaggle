/**
 * The real path of a folder the person picked, resolved by the Session Host on its own disk
 * (ADR 0079). The folder dialog stays in the window.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { invalidHostUiInput, requiredHostUiString } from './host-ui-operation-validation'

/**
 * The picked path through any symlink, so later project-model reads, writes and removals all key
 * the same identity. A path that cannot be resolved is kept as picked, as the window always did.
 * A relative path is refused: it would resolve against the Host's own working folder.
 */
export function canonicalizeProjectPathOperation(rawPickedPath: unknown) {
  return Effect.gen(function* () {
    const pickedPath = yield* requiredHostUiString(rawPickedPath, 'Picked path')
    if (!path.isAbsolute(pickedPath)) {
      return yield* invalidHostUiInput('Picked path must be absolute.')
    }
    return yield* Effect.promise(() => fs.realpath(pickedPath).catch(() => pickedPath))
  })
}
