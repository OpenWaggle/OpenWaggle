import * as Effect from 'effect/Effect'
import type * as Fiber from 'effect/Fiber'

/**
 * A value that belongs to one fiber and is not inherited: a fiber forked while it is set starts
 * with `initial`.
 *
 * Effect 4 replaced `FiberRef`s with context references, which every forked fiber inherits. A lock
 * holder's re-entrancy grant must not be inherited: a child fiber may outlive the lock, and a child
 * that stepped aside from its parent's grant would release a permit it does not own.
 */
export interface FiberLocal<A> {
  /** This fiber's value. */
  readonly get: Effect.Effect<A>
  /** Run `effect` with this fiber's value set to `value`, restoring the previous one after. */
  readonly locally: <B, E, R>(effect: Effect.Effect<B, E, R>, value: A) => Effect.Effect<B, E, R>
}

export function makeFiberLocal<A>(initial: A) {
  const values = new WeakMap<Fiber.Fiber<unknown, unknown>, { readonly value: A }>()
  const read = (fiber: Fiber.Fiber<unknown, unknown>) => {
    const entry = values.get(fiber)
    return entry ? entry.value : initial
  }
  return {
    get: Effect.withFiber((fiber) => Effect.succeed(read(fiber))),
    // The value is set inside `ensuring`, once the restore is registered. Set before it, an
    // interrupt that arrived while the fiber yielded in between would skip the restore and leave
    // the value set for the fiber's finalizers. Interrupted before the set, the restore puts back
    // the value that is already there.
    locally: (effect, value) =>
      Effect.withFiber((fiber) => {
        const previous = values.get(fiber)
        return Effect.ensuring(
          Effect.suspend(() => {
            values.set(fiber, { value })
            return effect
          }),
          Effect.sync(() => {
            if (previous) values.set(fiber, previous)
            else values.delete(fiber)
          }),
        )
      }),
  } satisfies FiberLocal<A>
}
