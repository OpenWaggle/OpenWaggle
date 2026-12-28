import { platformPath } from '../../../platform/platform-services'
import { isObjectValue } from '@shared/utils/object-shape'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { PI_INTERACTIVE_PEERS } from './pi-interactive-main-bundle'
import type { PiInteractiveModule, PiInteractivePeers } from './pi-interactive-module-contract'
import { PI_INTERACTIVE_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'

function isPiInteractiveModule(value: unknown): value is PiInteractiveModule {
  return (
    isObjectValue(value) &&
    'loadPiInteractive' in value &&
    typeof value.loadPiInteractive === 'function'
  )
}

/**
 * Loads the emitted Pi interactive module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), hands it the main bundle's modules it imports,
 * and returns the exports of Pi's index it holds.
 */
export function loadPiInteractiveModule(
  file: string = platformPath().join(__dirname, PI_INTERACTIVE_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  peers: PiInteractivePeers = PI_INTERACTIVE_PEERS,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'Pi interactive module', is: isPiInteractiveModule },
    runtime,
  )
  return loaded.loadPiInteractive(peers)
}
