import * as piCodingAgent from '@earendil-works/pi-coding-agent'
import { PI_INTERACTIVE_EXPORTS } from './pi-interactive-main-bundle'
import { loadPiInteractiveModule } from './pi-interactive-module'

function exportOf(module: object, name: string) {
  const value: unknown = Reflect.get(module, name)
  return value
}

/**
 * `namespace` with each of `names` added as a property that reads it from what `load` returns,
 * which is called once, the first time one of them is read. Every other property reads the
 * namespace's own binding each time, as an import of it does.
 */
export function withLazyExports(namespace: object, names: readonly string[], load: () => object) {
  let loaded: object | undefined
  const module = {}
  for (const name of Object.keys(namespace)) {
    Object.defineProperty(module, name, {
      enumerable: true,
      get: () => exportOf(namespace, name),
    })
  }
  for (const name of names) {
    Object.defineProperty(module, name, {
      enumerable: true,
      get: () => {
        loaded ??= load()
        return exportOf(loaded, name)
      },
    })
  }
  return module
}

/**
 * pi-coding-agent as an extension imports it: Pi's index, whole. In a built app the index's
 * exports of Pi's terminal UI and CLI (`main`, `InteractiveMode`, the UI components) are in a file
 * beside the main bundle (pi-interactive-module-file.ts), which the first read of one of them
 * loads. The main build hands this to the extensions Pi loads from a file, in place of its own
 * import of the index, and OpenWaggle hands it to the web search fork.
 */
export const piCodingAgentModule = withLazyExports(piCodingAgent, PI_INTERACTIVE_EXPORTS, () =>
  loadPiInteractiveModule(),
)
