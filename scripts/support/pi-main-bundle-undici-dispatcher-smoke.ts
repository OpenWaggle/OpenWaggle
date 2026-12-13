/**
 * Which dispatcher Node's global `fetch` uses once a bundle built with OpenWaggle's main
 * configuration has loaded undici. undici 8 makes its own Agent, which allows HTTP/2, the global
 * dispatcher when it loads and finds none under `Symbol.for('undici.globalDispatcher.2')`, and then
 * replaces the one under `.1`, which the fetch of a Node that bundles undici 7 reads, with a
 * wrapper of that Agent. The bundle's loader loads Node's fetch first and puts its `.1` dispatcher
 * back (src/main/adapters/undici/undici-module.ts). Which keys a Node's bundled undici sets differs
 * by version, so only a real Node or Electron shows the result: this reads both keys around a load
 * of undici, in a process that had already used fetch (`expectNodeDispatchers`, from the undici
 * smoke) and in one whose first use of either is the loader (`checkUndiciBeforeNodeFetch`, a
 * script of its own, pi-main-bundle-undici-first-entry.ts).
 */
import { loadUndici } from '../../src/main/adapters/undici/undici'
import { UNDICI_MODULE_FILE_NAME } from '../../src/main/adapters/undici/undici-module-file'
import type { UndiciModule } from '../../src/main/adapters/undici/undici-module'
import { loadedModuleExports } from './pi-main-bundle-smoke-loaded-modules'

const DISPATCHER = Symbol.for('undici.globalDispatcher.2')
const LEGACY_DISPATCHER = Symbol.for('undici.globalDispatcher.1')

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

interface GlobalDispatchers {
  readonly current: unknown
  readonly legacy: unknown
}

/** The dispatchers the process's fetch implementations share, under undici's two keys. */
export function globalDispatchers() {
  const current: unknown = Reflect.get(globalThis, DISPATCHER)
  const legacy: unknown = Reflect.get(globalThis, LEGACY_DISPATCHER)
  return { current, legacy }
}

/**
 * Fails unless Node's fetch has the dispatcher it had before `undici` loaded: the legacy key is
 * set and holds no wrapper the loaded undici made, and a key that was set at `before` holds the
 * same object.
 *
 * The other key may hold the loaded undici's own Agent: a Node whose bundled undici sets only the
 * legacy key (7.21 in Node 24.14) does not read it. A Node whose fetch does read it (Node 26)
 * sets it when its fetch loads, which the loader makes happen first, and the legacy key shows that
 * it did: undici 8 replaces both keys or neither.
 */
export function expectNodeDispatchers(
  undici: Pick<UndiciModule, 'Dispatcher1Wrapper'>,
  before: GlobalDispatchers,
  when: string,
) {
  const { current, legacy } = globalDispatchers()
  if (legacy === undefined) {
    throw smokeFailure(`${when}, Node's fetch had set no global dispatcher`)
  }
  if (legacy instanceof undici.Dispatcher1Wrapper) {
    throw smokeFailure(
      `${when}, ${UNDICI_MODULE_FILE_NAME} had made its own Agent the dispatcher of Node's fetch`,
    )
  }
  const kept =
    (before.current === undefined || before.current === current) &&
    (before.legacy === undefined || before.legacy === legacy)
  if (!kept) throw smokeFailure(`${when}, the global dispatchers were no longer the same objects`)
}

/** A process whose first use of fetch or undici is the bundle's undici loader. */
export async function checkUndiciBeforeNodeFetch(bundleDirectory: string) {
  const before = globalDispatchers()
  if (before.current !== undefined || before.legacy !== undefined) {
    throw smokeFailure(
      "something loaded Node's fetch before the undici loader ran, so this run cannot show that the loader loads it before undici",
    )
  }
  const undici = await loadUndici()
  if (loadedModuleExports(bundleDirectory, UNDICI_MODULE_FILE_NAME) !== undici) {
    throw smokeFailure(`the bundle's undici loader did not load ${UNDICI_MODULE_FILE_NAME}`)
  }
  expectNodeDispatchers(undici, before, 'after undici loaded in a process that had not used fetch')
  return `Node's fetch kept its own dispatcher when ${UNDICI_MODULE_FILE_NAME} loaded before anything used fetch`
}
