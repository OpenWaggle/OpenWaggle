/**
 * The platform services of this process (ADR 0083): FileSystem, Path, the child process spawner,
 * Stdio and Terminal. The process's composition root builds them once from the runtime's
 * platform layer (`install-node-platform-services.ts` for Node and Electron) and installs them
 * here before any other module runs. The Effect runtimes take them from here
 * (`PlatformServicesLive`), and code that is not an Effect yet runs its platform effects through
 * `runPlatformEffect`, so a process builds its platform layer once and no module picks a runtime
 * of its own.
 */
import * as Context from 'effect/Context'
import type { Effect as EffectType } from 'effect/Effect'
import * as Effect from 'effect/Effect'
import type { FileSystem } from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import type { Stdio } from 'effect/Stdio'
import type { Terminal } from 'effect/Terminal'

export type PlatformServices = ChildProcessSpawner | FileSystem | Path.Path | Stdio | Terminal

let installedServices: Context.Context<PlatformServices> | null = null

/** Called once, by the process's composition root, before any platform effect runs. */
export function installPlatformServices(services: Context.Context<PlatformServices>) {
  installedServices = services
}

function platformServices() {
  if (installedServices === null) {
    throw new Error('Platform services have not been installed by the composition root')
  }
  return installedServices
}

/** The installed services as a layer, for the composition root's runtime. */
export const PlatformServicesLive = Layer.effectContext(Effect.sync(platformServices))

/** Runs a platform effect from code that is not an Effect yet. */
export function runPlatformEffect<A, E>(effect: EffectType<A, E, PlatformServices>) {
  return Effect.runPromise(Effect.provideContext(effect, platformServices()))
}

/** The Path service for synchronous code; call it where the path is needed, not at module load. */
export function platformPath() {
  return Context.get(platformServices(), Path.Path)
}
