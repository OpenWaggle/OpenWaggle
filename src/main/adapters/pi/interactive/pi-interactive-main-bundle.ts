import type { PiInteractivePeers } from './pi-interactive-module-contract'

/**
 * What the main bundle knows of the Pi interactive module. In the main build this module's place
 * is taken by one the build writes (scripts/vite/pi-interactive-main-plugin.ts), with the modules
 * the emitted file shares with the main bundle and the names Pi's index no longer exports. From
 * source, as under test, Pi's index exports everything and no file is emitted, so both are empty.
 */
export const PI_INTERACTIVE_PEERS: PiInteractivePeers = {}

/** The exports of Pi's index that are in the emitted file instead of the main bundle. */
export const PI_INTERACTIVE_EXPORTS: readonly string[] = []
