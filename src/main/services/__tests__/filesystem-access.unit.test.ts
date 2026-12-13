import * as FileSystem from 'effect/FileSystem'
import * as NodeServices from '@effect/platform-node/NodeServices'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'

describe('FileSystem via NodeServices', () => {
  it('is accessible through NodeServices.layer (already in AppLayer)', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        return typeof fs.readFile === 'function' && typeof fs.writeFile === 'function'
      }).pipe(Effect.provide(NodeServices.layer)),
    )

    expect(result).toBe(true)
  })
})
