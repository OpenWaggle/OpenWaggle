import path from 'node:path'
import { PULL_REQUEST_TOOLS_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  PULL_REQUEST_TOOLS_PEER_PACKAGES,
  PULL_REQUEST_TOOLS_PEER_SOURCES,
} from '../../src/main/adapters/pi/pull-request-tools/pull-request-tools-module-file'
import { GITHUB_CHANGE_REQUESTS_LAZY_MODULE } from './github-change-requests-lazy-module'
import { GITLAB_LAZY_MODULE } from './gitlab-lazy-module'
import { TANSTACK_SOURCE_LAZY_MODULE } from './tanstack-source-lazy-module'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The agent's pull request tools past their registration (issue #702,
 * src/main/adapters/pi/pull-request-tools/pull-request-tools-module-file.ts), built from
 * OpenWaggle's own source. It also holds the rules of the writes' approvals with this machine's
 * file of them, and a window's reads of a request by its URL. Its peers are the main bundle's
 * modules it imports (the tools' schemas, the authorize channel, redaction, the change-request URL
 * parser, file access, the logger), so the file holds no copy of a module the main bundle holds
 * (`peers.sources`, checked by `check:main-bundle`).
 */
export const PULL_REQUEST_TOOLS_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/pi/pull-request-tools/pull-request-tools-module-entry.ts'),
  fileName: PULL_REQUEST_TOOLS_MODULE_FILE_NAME,
  external: [],
  peers: {
    packages: PULL_REQUEST_TOOLS_PEER_PACKAGES,
    sources: PULL_REQUEST_TOOLS_PEER_SOURCES,
    slot: path.resolve(
      'src/main/adapters/pi/pull-request-tools/pull-request-tools-module-peers.ts',
    ),
    slotExport: 'pullRequestToolsPeer',
  },
  owns: [],
}

/** The source-control modules built from OpenWaggle's own source, for the main build's list. */
export const SOURCE_CONTROL_LAZY_MODULES: readonly MainLazyModule[] = [
  GITHUB_CHANGE_REQUESTS_LAZY_MODULE,
  TANSTACK_SOURCE_LAZY_MODULE,
  GITLAB_LAZY_MODULE,
  PULL_REQUEST_TOOLS_LAZY_MODULE,
]
