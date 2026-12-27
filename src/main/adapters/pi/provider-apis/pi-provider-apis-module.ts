import { platformPath } from '../../../platform/platform-services'
import { isObjectValue } from '@shared/utils/object-shape'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { PI_PROVIDER_APIS_PEERS } from './pi-provider-apis-main-bundle'
import type { PiProviderApisModule, PiProviderApisPeers } from './pi-provider-apis-module-contract'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'

function isPiProviderApisModule(value: unknown): value is PiProviderApisModule {
  return (
    isObjectValue(value) &&
    'loadPiProviderApi' in value &&
    typeof value.loadPiProviderApi === 'function'
  )
}

/**
 * The exports of one of Pi's provider API modules (`api`, its path inside pi-ai's dist). In the
 * main build, each `import()` of an API by pi-ai's `.lazy.js` modules resolves to a call of this:
 * it loads the emitted Pi provider APIs module from beside the main bundle, writing its compile
 * cache entry after the load (main-lazy-module-file.ts), hands it the main bundle's modules it
 * imports, and returns what the API module exports.
 */
export function loadPiProviderApi(
  api: string,
  file: string = platformPath().join(__dirname, PI_PROVIDER_APIS_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  peers: PiProviderApisPeers = PI_PROVIDER_APIS_PEERS,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'Pi provider APIs module', is: isPiProviderApisModule },
    runtime,
  )
  return loaded.loadPiProviderApi(api, peers)
}

/**
 * Exports of a stand-in whose first load failed. Each `import()` of the API reads them through
 * Rolldown's `__toESM`, whose first read here throws while the file cannot load, so a request makes
 * one load and logs one warning (main-lazy-module-file.ts). The first read follows the stand-in's
 * own failed load in the same request, so it throws that failure instead of loading again. Every
 * later read loads again until a load succeeds; its exports are kept and returned from then on.
 * Their target is empty and extensible, so a property they report is configurable, as the Proxy
 * invariants require.
 */
function exportsLoadedOnRead(load: () => object, firstFailure: unknown) {
  let loaded: object | undefined
  let unthrown: { readonly failure: unknown } | undefined = { failure: firstFailure }
  const exports = () => {
    if (loaded !== undefined) return loaded
    if (unthrown !== undefined) {
      const { failure } = unthrown
      unthrown = undefined
      throw failure
    }
    loaded = load()
    return loaded
  }
  const target: object = {}
  return new Proxy(target, {
    get: (_target, key) => {
      const value: unknown = Reflect.get(exports(), key)
      return value
    },
    has: (_target, key) => Reflect.has(exports(), key),
    ownKeys: () => Reflect.ownKeys(exports()),
    getOwnPropertyDescriptor: (_target, key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(exports(), key)
      return descriptor === undefined ? undefined : { ...descriptor, configurable: true }
    },
  })
}

/**
 * What the main build's stand-in for one provider API module exports (apiStandInSource in
 * scripts/vite/pi-provider-apis-main-plugin.ts). Rolldown evaluates a CommonJS stand-in once and
 * keeps its `module.exports` even when that evaluation throws, so a load that failed there would
 * leave every later `import()` of the API an empty object, and pi-ai would fail with "stream is
 * not a function" instead of why the file did not load. A failed load returns exports that load
 * again when read instead: each request fails with its load's own error, until a load succeeds.
 */
export function piProviderApiExports(
  api: string,
  file?: string,
  runtime?: MainLazyModuleFileRuntime,
  peers?: PiProviderApisPeers,
) {
  const load = () => loadPiProviderApi(api, file, runtime, peers)
  try {
    return load()
  } catch (failure) {
    return exportsLoadedOnRead(load, failure)
  }
}
