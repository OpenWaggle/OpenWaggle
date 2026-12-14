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
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'

export type PlatformServices =
  | ChildProcessSpawner
  | FileSystem.FileSystem
  | Path.Path
  | Stdio.Stdio
  | Terminal.Terminal

/**
 * The services travel on `globalThis` under a registered symbol, so a copy of this module loaded
 * after the install (a test's `vi.resetModules()`) reads the same build instead of none.
 */
const SERVICES_KEY = Symbol.for('openwaggle.platform-services')

let adopted: {
  readonly source: unknown
  readonly services: Context.Context<PlatformServices>
} | null = null

/** Called once, by the process's composition root, before any platform effect runs. */
export function installPlatformServices(services: Context.Context<PlatformServices>) {
  Reflect.set(globalThis, SERVICES_KEY, services)
  adopted = { source: services, services }
}

/** The installed context with each platform service read out of it, so its type is checked. */
function adoptServices(source: unknown) {
  const services = Context.isContext(source)
    ? Option.all({
        fileSystem: Context.getOption(source, FileSystem.FileSystem),
        path: Context.getOption(source, Path.Path),
        spawner: Context.getOption(source, ChildProcessSpawner),
        stdio: Context.getOption(source, Stdio.Stdio),
        terminal: Context.getOption(source, Terminal.Terminal),
      })
    : Option.none()
  if (Option.isNone(services)) {
    throw new Error('Platform services have not been installed by the composition root')
  }
  const { fileSystem, path, spawner, stdio, terminal } = services.value
  return Context.make(FileSystem.FileSystem, fileSystem).pipe(
    Context.add(Path.Path, path),
    Context.add(ChildProcessSpawner, spawner),
    Context.add(Stdio.Stdio, stdio),
    Context.add(Terminal.Terminal, terminal),
  )
}

function platformServices() {
  const source: unknown = Reflect.get(globalThis, SERVICES_KEY)
  const current = adopted
  if (current !== null && current.source === source) return current.services
  const services = adoptServices(source)
  adopted = { source, services }
  return services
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
