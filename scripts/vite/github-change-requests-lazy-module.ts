import path from 'node:path'
import { GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  GITHUB_CHANGE_REQUESTS_PEER_PACKAGES,
  GITHUB_CHANGE_REQUESTS_PEER_SOURCES,
} from '../../src/main/adapters/source-control/github-change-requests/github-change-requests-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The GitHub change-request driver and API client (ADR 0098,
 * src/main/adapters/source-control/github-change-requests/github-change-requests-module-file.ts),
 * built from OpenWaggle's own source. Its peers are the main bundle's modules it imports (the
 * schema helpers, the logger, the shared change-request types), so the file holds no copy of a
 * module the main bundle holds (`peers.sources`, checked by `check:main-bundle`).
 */
export const GITHUB_CHANGE_REQUESTS_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve(
    'src/main/adapters/source-control/github-change-requests/github-change-requests-module-entry.ts',
  ),
  fileName: GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME,
  external: [],
  peers: {
    packages: GITHUB_CHANGE_REQUESTS_PEER_PACKAGES,
    sources: GITHUB_CHANGE_REQUESTS_PEER_SOURCES,
    slot: path.resolve(
      'src/main/adapters/source-control/github-change-requests/github-change-requests-module-peers.ts',
    ),
    slotExport: 'githubChangeRequestsPeer',
  },
  owns: [],
}
