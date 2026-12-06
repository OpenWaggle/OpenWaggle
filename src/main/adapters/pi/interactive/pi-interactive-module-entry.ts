/**
 * The emitted Pi interactive module (pi-interactive-module-file.ts): the modules of Pi's terminal
 * UI and CLI, in a file of its own beside the main bundle. None of them runs when the file loads.
 * They start when `loadPiInteractive` requires them, after the main bundle's modules they import
 * are in place, and all in that call: an extension reads one of their exports as a property, which
 * cannot wait for an `import()`.
 */
import { piInteractiveRoots } from 'openwaggle:pi-interactive-roots'
import type { PiInteractiveModule } from './pi-interactive-module-contract'
import { providePiInteractivePeers } from './pi-interactive-module-peers'

export const loadPiInteractive: PiInteractiveModule['loadPiInteractive'] = (peers) => {
  providePiInteractivePeers(peers)
  return piInteractiveRoots()
}
