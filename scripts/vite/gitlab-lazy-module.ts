import path from 'node:path'
import { GITLAB_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  GITLAB_PEER_PACKAGES,
  GITLAB_PEER_SOURCES,
} from '../../src/main/adapters/source-control/gitlab-module/gitlab-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The GitLab driver and its `glab api` client (ADR 0109,
 * src/main/adapters/source-control/gitlab-module/gitlab-module-file.ts), built from OpenWaggle's
 * own source. Its peers are the main bundle's modules it imports, so the file holds no copy of a
 * module the main bundle holds (`peers.sources`, checked by `check:main-bundle`).
 */
export const GITLAB_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/source-control/gitlab-module/gitlab-module-entry.ts'),
  fileName: GITLAB_MODULE_FILE_NAME,
  external: [],
  peers: {
    packages: GITLAB_PEER_PACKAGES,
    sources: GITLAB_PEER_SOURCES,
    slot: path.resolve('src/main/adapters/source-control/gitlab-module/gitlab-module-peers.ts'),
    slotExport: 'gitlabPeer',
  },
  owns: [],
}
