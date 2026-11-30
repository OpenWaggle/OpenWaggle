import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Scheduler from 'effect/Scheduler'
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

  // Effect 3's Effect.locally had no window where the value is set without its restore.
  it('is never left set for a finalizer, wherever an interrupt lands', async () => {
    const observed: string[][] = []
    // Yielding after every operation lets the interrupt land at each step of locally() in turn.
    for (let ticks = 0; ticks < 40; ticks += 1) {
      const local = makeFiberLocal('initial')
      const seen: string[] = []
      const child = Effect.ensuring(
        local.locally(Effect.never, 'grant'),
        Effect.flatMap(local.get, (value) => Effect.sync(() => seen.push(value))),
      ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1))
      await Effect.runPromise(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(child)
          for (let tick = 0; tick < ticks; tick += 1) yield* Effect.yieldNow
          yield* Fiber.interrupt(fiber)
        }),
      )
      observed.push(seen)
    }
    // An interrupt before the child starts runs no finalizer; every other one sees no grant.
    expect(observed.filter((seen) => seen.length > 0).length).toBeGreaterThan(30)
    expect(observed.flat().every((value) => value === 'initial')).toBe(true)
  })
})
