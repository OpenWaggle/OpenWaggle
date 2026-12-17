/**
 * A value that follows asynchronous work, Promise code included (ADR 0089). Effect code keeps its
 * own context; this is for state an Effect context cannot reach, such as the Git mutation scope
 * that a Promise chain started inside a mutation must still see.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

export interface AsyncContext<T> {
  /** The value of the innermost `run` this call is inside, or undefined outside any. */
  readonly get: () => T | undefined
  readonly run: <R>(value: T, work: () => R) => R
}

export function makeAsyncContext<T>() {
  const storage = new AsyncLocalStorage<T>()
  const context: AsyncContext<T> = {
    get: () => storage.getStore(),
    run: (value, work) => storage.run(value, work),
  }
  return context
}
