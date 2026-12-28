import path from 'node:path'
import { WORKSPACE_HANDOFF_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  WORKSPACE_HANDOFF_PEER_PACKAGES,
  WORKSPACE_HANDOFF_PEER_SOURCES,
} from '../../src/main/adapters/git/workspace-handoff-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The Workspace handoff (src/main/adapters/git/workspace-handoff-module-file.ts), the first main
 * lazy module built from OpenWaggle's own source rather than a package's. Its peers are the main
 * bundle's modules it imports, the Git mutation lock and its bounds among them, so the file holds
 * no copy of a module the main bundle holds (`peers.sources`, checked by `check:main-bundle`).
 */
export const WORKSPACE_HANDOFF_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/git/workspace-handoff-module-entry.ts'),
  fileName: WORKSPACE_HANDOFF_MODULE_FILE_NAME,
  external: [],
  peers: {
    packages: WORKSPACE_HANDOFF_PEER_PACKAGES,
    sources: WORKSPACE_HANDOFF_PEER_SOURCES,
    slot: path.resolve('src/main/adapters/git/workspace-handoff-module-peers.ts'),
    slotExport: 'workspaceHandoffPeer',
  },
  owns: [],
}
