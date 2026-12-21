import path from 'node:path'
import {
  SERVER_CLI_MODULE_FILE_NAME,
  SERVER_CLI_PEER_PACKAGES,
  SERVER_CLI_PEER_SOURCES,
} from '../../src/main/adapters/server-cli/server-cli-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The server CLI commands (`openwaggle setup`, `openwaggle uninstall`, `openwaggle providers`,
 * ADR 0095) emitted beside the main bundle so no process compiles them at startup.
 */
export const SERVER_CLI_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/server-cli/server-cli-module-entry.ts'),
  fileName: SERVER_CLI_MODULE_FILE_NAME,
  external: [],
  peers: {
    packages: SERVER_CLI_PEER_PACKAGES,
    sources: SERVER_CLI_PEER_SOURCES,
    slot: path.resolve('src/main/adapters/server-cli/server-cli-module-peers.ts'),
    slotExport: 'serverCliPeer',
  },
  owns: [],
}
