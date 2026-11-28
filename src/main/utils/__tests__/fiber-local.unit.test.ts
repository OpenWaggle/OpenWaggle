import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { describe, expect, it } from 'vitest'
import { makeFiberLocal } from '../fiber-local'

describe('a fiber-local value', () => {
  it('is set for the effect it wraps and restored after, even on failure', async () => {
    const local = makeFiberLocal('initial')
    const seen = await Effect.runPromise(
      Effect.gen(function* () {
        const inside = yield* local.locally(
          local
            .locally(local.get, 'inner')
            .pipe(Effect.flatMap((inner) => Effect.map(local.get, (outer) => [inner, outer]))),
          'outer',
        )
        yield* Effect.exit(local.locally(Effect.fail('no'), 'failed'))
        return [...inside, yield* local.get]
      }),
    )
    expect(seen).toEqual(['inner', 'outer', 'initial'])
  })

  // Effect 3's FiberRef reset on fork: a child must not inherit its parent's lock grant.
  it('is not inherited by a forked fiber', async () => {
    const local = makeFiberLocal('initial')
    const seen = await Effect.runPromise(
      local.locally(
        Effect.gen(function* () {
          const child = yield* Effect.forkChild(local.get)
          return [yield* local.get, yield* Fiber.join(child)]
        }),
        'parent',
      ),
    )
    expect(seen).toEqual(['parent', 'initial'])
  })
})
