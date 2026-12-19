/**
 * The platform services of this process (ADR 0089): FileSystem, Path, the child process spawner,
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
import { fileSystemInSystemWords, spawnerInSystemWords } from './file-system-in-system-words.ts'
import { spawnerObservingProcessGroups } from './process-group-spawns.ts'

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
  adopted = null
}

/**
 * The installed context with each platform service read out of it, so its type is checked. The
 * file system and the spawner fail in the system's words (`file-system-in-system-words.ts`),
 * whichever ones the root or a test installed, and the spawner hands each process group it starts
 * to the Session Host's record of them (`process-group-spawns.ts`).
 */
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
  return Context.make(FileSystem.FileSystem, fileSystemInSystemWords(fileSystem)).pipe(
    Context.add(Path.Path, path),
    Context.add(
      ChildProcessSpawner,
      spawnerObservingProcessGroups(spawnerInSystemWords(spawner), process.platform),
    ),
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

/**
 * Runs a platform effect from code that is not an Effect yet. A file failure rejects in the
 * system's words, with Node's message and `code`.
 */
export function runPlatformEffect<A, E>(effect: EffectType<A, E, PlatformServices>) {
  return Effect.runPromise(Effect.provideContext(effect, platformServices()))
}

/** The Path service for synchronous code; call it where the path is needed, not at module load. */
export function platformPath() {
  return Context.get(platformServices(), Path.Path)
}

/** Path semantics of one operating system, whatever this process runs on. */
export type PathFlavour = 'posix' | 'win32'

export type PlatformPathFlavours = Readonly<Record<PathFlavour, Path.Path>>

const PATH_FLAVOURS_KEY = Symbol.for('openwaggle.platform-path-flavours')

function isPathService(value: unknown): value is Path.Path {
  return typeof value === 'object' && value !== null && Path.TypeId in value
}

/** Called once, by the composition root, with its runtime's POSIX and Windows Path services. */
export function installPlatformPathFlavours(flavours: PlatformPathFlavours) {
  Reflect.set(globalThis, PATH_FLAVOURS_KEY, flavours)
}

/**
 * The Path service with `flavour`'s semantics, for code that handles another system's paths: a
 * Windows path read on macOS, or a POSIX path a Windows Host sends to a remote machine.
 */
export function platformPathFor(flavour: PathFlavour) {
  const flavours: unknown = Reflect.get(globalThis, PATH_FLAVOURS_KEY)
  const path: unknown =
    typeof flavours === 'object' && flavours !== null ? Reflect.get(flavours, flavour) : undefined
  if (!isPathService(path)) {
    throw new Error('Platform path flavours have not been installed by the composition root')
  }
  return path
}
