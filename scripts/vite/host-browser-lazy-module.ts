import path from 'node:path'
import { HOST_BROWSER_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  HOST_BROWSER_EXTERNAL_PACKAGES,
  HOST_BROWSER_PEER_PACKAGES,
  HOST_BROWSER_PEER_SOURCES,
} from '../../src/main/adapters/host-browser/host-browser-module-file'
import { frameRuntimeImportPlugin } from './frame-runtime-import'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The Session Host's headless browser, its download and `openwaggle browser setup`
 * (src/main/adapters/host-browser/host-browser-module-file.ts, ADR 0094). Its peers are the main
 * bundle's modules it imports, the refused-action error and the notices service among them, so the
 * file holds no copy of a module the main bundle holds (`peers.sources`, checked by
 * `check:main-bundle`). playwright-core stays installed and loads when the browser launches.
 */
export const HOST_BROWSER_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/host-browser/host-browser-module-entry.ts'),
  fileName: HOST_BROWSER_MODULE_FILE_NAME,
  external: [...HOST_BROWSER_EXTERNAL_PACKAGES],
  // The Visualization check's page script is built from typed source (`?frame-runtime`).
  plugins: [frameRuntimeImportPlugin()],
  peers: {
    packages: HOST_BROWSER_PEER_PACKAGES,
    sources: HOST_BROWSER_PEER_SOURCES,
    slot: path.resolve('src/main/adapters/host-browser/host-browser-module-peers.ts'),
    slotExport: 'hostBrowserPeer',
  },
  owns: [],
}
