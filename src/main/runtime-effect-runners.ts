import type * as Effect from 'effect/Effect'
import type * as Exit from 'effect/Exit'
import type * as SqlClient from 'effect/sql/SqlClient'
import {
  type HostEffectRunOptions,
  type HostRunnerServices,
  setHostEffectRunner,
} from './application/host-effect-runner'
import { setStoreEffectRunner } from './store/store-runtime'

type RunnerServices = SqlClient.SqlClient | HostRunnerServices

interface RunnableRuntime {
  readonly runPromise: <A, E>(effect: Effect.Effect<A, E, RunnerServices>) => Promise<A>
  readonly runPromiseExit: <A, E>(
    effect: Effect.Effect<A, E, RunnerServices>,
    options?: HostEffectRunOptions,
  ) => Promise<Exit.Exit<A, unknown>>
}

/** Gives the Store and the Host's adapters a way onto the runtime, which tests replace. */
export function installEffectRunners(getRuntime: () => RunnableRuntime) {
  setStoreEffectRunner((effect) => getRuntime().runPromise(effect))
  setHostEffectRunner((effect, options) => getRuntime().runPromiseExit(effect, options))
}
