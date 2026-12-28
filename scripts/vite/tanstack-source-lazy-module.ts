import path from 'node:path'
import { TANSTACK_SOURCE_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  TANSTACK_SOURCE_PEER_PACKAGES,
  TANSTACK_SOURCE_PEER_SOURCES,
} from '../../src/main/adapters/source-control/tanstack-source-module/tanstack-source-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The TanStack Source driver and its REST client (ADR 0109,
 * src/main/adapters/source-control/tanstack-source-module/tanstack-source-module-file.ts), built
 * from OpenWaggle's own source. Its peers are the main bundle's modules it imports, so the file
 * holds no copy of a module the main bundle holds (`peers.sources`, checked by `check:main-bundle`).
 */
export const TANSTACK_SOURCE_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve(
    'src/main/adapters/source-control/tanstack-source-module/tanstack-source-module-entry.ts',
  ),
  fileName: TANSTACK_SOURCE_MODULE_FILE_NAME,
  external: [],
  peers: {
    packages: TANSTACK_SOURCE_PEER_PACKAGES,
    sources: TANSTACK_SOURCE_PEER_SOURCES,
    slot: path.resolve(
      'src/main/adapters/source-control/tanstack-source-module/tanstack-source-module-peers.ts',
    ),
    slotExport: 'tanstackSourcePeer',
  },
  owns: [],
}
