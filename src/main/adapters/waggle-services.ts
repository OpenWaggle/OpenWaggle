import * as Layer from 'effect/Layer'
import { ExtensionRuntimeSelectionLive } from '../runtime-extension-selection'
import { AppDatabaseLive } from '../services/database-service'
import { SettingsService } from '../services/settings-service'
import { ProviderServiceLive } from './pi/pi-provider-service'
import { HostParallelWaggleAdmissionLive } from './parallel-waggle-admission-host'
import { HostParallelWaggleGroupEventsLive } from './parallel-waggle-group-events-host'
import { ParallelWaggleGroupServiceLive } from './parallel-waggle-group-service-live'
import { HostParallelWaggleSessionsLive } from './parallel-waggle-sessions-host'
import { GitParallelWaggleWorkspacesLive } from './parallel-waggle-workspaces-git'
import { SettingsParallelWaggleRepositoryLive } from './settings-parallel-waggle-repository'
import { SettingsWagglePresetsRepositoryLive } from './settings-waggle-presets-repository'
import { SqliteParallelWaggleGroupRepositoryLive } from './sqlite-parallel-waggle-group-repository'

/**
 * What Waggle keeps and serves on the Session Host: the Sequential Waggle presets, Parallel
 * Waggle's Lineups and defaults, and its groups of peer root Sessions (ADR 0100). The group
 * service needs the database, the provider catalog and the Settings service, which the runtime
 * provides to it.
 */
export const ParallelWaggleGroupsLive = ParallelWaggleGroupServiceLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      SqliteParallelWaggleGroupRepositoryLive,
      HostParallelWaggleSessionsLive,
      GitParallelWaggleWorkspacesLive,
      HostParallelWaggleAdmissionLive,
      HostParallelWaggleGroupEventsLive,
      SettingsParallelWaggleRepositoryLive,
    ),
  ),
)

const WaggleDependenciesLive = Layer.mergeAll(
  AppDatabaseLive,
  SettingsService.Live,
  ProviderServiceLive.pipe(Layer.provide(ExtensionRuntimeSelectionLive)),
)

export const WaggleServicesLive = Layer.mergeAll(
  SettingsWagglePresetsRepositoryLive,
  SettingsParallelWaggleRepositoryLive,
  ParallelWaggleGroupsLive,
).pipe(Layer.provide(WaggleDependenciesLive))
