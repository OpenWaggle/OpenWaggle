/**
 * What `runtime.ts` wires around its layers: the runners that give the Store and the Host's
 * adapters a way onto the runtime, and Waggle's services, which a standalone command replaces
 * with stand-ins (ADR 0100).
 */
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SettingsWagglePresetsRepositoryLive } from './adapters/settings-waggle-presets-repository'
import { ParallelWaggleGroupMaintenance } from './ports/parallel-waggle-group-maintenance'
import { ParallelWaggleService } from './ports/parallel-waggle-service'
import { ParallelWaggleSettingsRepository } from './ports/parallel-waggle-settings-repository'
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

/** Set by the build (`main-lazy-module-define.ts`): true in the standalone commands' bundle. */
declare const __OW_STANDALONE_COMMANDS__: boolean | undefined

/**
 * True in the standalone commands' bundle, whose runtime never starts the Host's services. A Host
 * service behind `STANDALONE_COMMANDS ? … : import(…)` is not in `cli-main.js`, nor is most of what
 * `startSessionHostOwnedServices` starts, which returns first there (`runtime.ts`).
 */
export const STANDALONE_COMMANDS =
  typeof __OW_STANDALONE_COMMANDS__ !== 'undefined' && __OW_STANDALONE_COMMANDS__

const unavailable = () =>
  Effect.die(new Error('The Session Host serves Parallel Waggle; a standalone command never does.'))

/**
 * What a standalone command's runtime holds in place of Parallel Waggle's groups: the commands
 * never serve a request for one, and the build drops the group service, its adapters and their
 * dependencies from `cli-main.js` (about 80 KB, where the Host's bundles keep them).
 */
export function standaloneParallelWaggleLive() {
  return Layer.mergeAll(
    Layer.succeed(
      ParallelWaggleService,
      ParallelWaggleService.of({
        listGroups: unavailable,
        listHeldSessions: unavailable,
        getGroup: unavailable,
        groupForKey: unavailable,
        inspectGroup: unavailable,
        readReplies: unavailable,
        askOtherModels: unavailable,
        createGroup: unavailable,
        addAttempt: unavailable,
        startFusion: unavailable,
        keep: unavailable,
        archiveGroup: unavailable,
        detachMember: unavailable,
        retryAttempt: unavailable,
        renameGroup: unavailable,
      }),
    ),
    Layer.succeed(
      ParallelWaggleGroupMaintenance,
      ParallelWaggleGroupMaintenance.of({
        sessionChanged: unavailable,
        recover: unavailable,
        sweep: unavailable,
      }),
    ),
    Layer.succeed(
      ParallelWaggleSettingsRepository,
      ParallelWaggleSettingsRepository.of({
        listLineups: unavailable,
        saveLineup: unavailable,
        deleteLineup: unavailable,
        getDefaults: unavailable,
        setDefaults: unavailable,
        getDefaultLineup: unavailable,
        getDefaultLineups: unavailable,
        setDefaultLineup: unavailable,
      }),
    ),
  )
}

/**
 * Waggle's services for the runtime: the Sequential presets, Lineups and Parallel Waggle's groups
 * (ADR 0100). The groups' adapters load on the runtime's first build in the Host's bundles; a
 * standalone command holds stand-ins that fail if asked.
 */
export const WaggleServicesLive = STANDALONE_COMMANDS
  ? Layer.mergeAll(SettingsWagglePresetsRepositoryLive, standaloneParallelWaggleLive())
  : Layer.unwrap(
      Effect.promise(() => import('./adapters/waggle-services')).pipe(
        Effect.map((module) => module.WaggleServicesLive),
      ),
    )
