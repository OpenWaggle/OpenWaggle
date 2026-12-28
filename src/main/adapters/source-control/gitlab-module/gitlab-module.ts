import { match, matchBy } from '@openwaggle/ts-match'
import { Schema, safeDecodeUnknown } from '@shared/schema'
import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { changeRequestChecksState } from '@shared/types/change-request-hosted'
import { sourceControlCliForProvider } from '@shared/types/source-control'
import * as objectShape from '@shared/utils/object-shape'
import { redactSensitiveText } from '@shared/utils/redact'
import { createLogger } from '../../../logger'
import * as platformServices from '../../../platform/platform-services'
import { lazyModule } from '../../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { GITLAB_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import type * as GitlabApiModule from '../gitlab-driver/gitlab-change-request-driver'
import type { GitlabPeers } from './gitlab-module-file'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What the main bundle calls of the GitLab module (gitlab-change-request-driver.ts). */
export type GitlabModuleApi = typeof GitlabApiModule

/** What the emitted file exports (gitlab-module-entry.ts). */
interface GitlabModule {
  readonly loadGitlab: (peers: GitlabPeers) => Promise<GitlabModuleApi>
}

/**
 * The main bundle's own modules the emitted file imports (gitlab-module-file.ts), each with only
 * the members the driver reads: a whole namespace would keep every export of its file in the main
 * bundle. The integration test of the emitted file keeps these lists equal to them.
 */
const GITLAB_PEERS: GitlabPeers = {
  'src/main/logger.ts': { createLogger },
  'src/shared/schema.ts': {
    safeDecodeUnknown,
    Schema: {
      Array: Schema.Array,
      Boolean: Schema.Boolean,
      NullOr: Schema.NullOr,
      Number: Schema.Number,
      optionalKey: Schema.optionalKey,
      String: Schema.String,
      Struct: Schema.Struct,
      Unknown: Schema.Unknown,
    },
  },
  'src/shared/types/change-request-driver.ts': { NO_CHANGE_REQUEST_CAPABILITIES },
  'src/shared/types/change-request-hosted.ts': { changeRequestChecksState },
  'src/shared/types/source-control.ts': { sourceControlCliForProvider },
  'src/shared/utils/redact.ts': { redactSensitiveText },
  '@openwaggle/ts-match': { match, matchBy },
}

function isGitlabModule(value: unknown): value is GitlabModule {
  return (
    objectShape.isObjectValue(value) &&
    'loadGitlab' in value &&
    typeof value.loadGitlab === 'function'
  )
}

function builtFile() {
  return platformServices.platformPath().join(__dirname, GITLAB_MODULE_FILE_NAME)
}

/** Loads the emitted module from beside the main bundle and hands it the peers. */
export async function loadGitlabModule(
  file: string = builtFile(),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'GitLab module', is: isGitlabModule },
    runtime,
  )
  return loaded.loadGitlab(GITLAB_PEERS)
}

/**
 * The GitLab client and driver, loaded on their first use. A built app keeps them in a file of
 * their own beside the main bundle; the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the
 * import below. Anything else that runs this source, such as a test, imports the module itself.
 */
export const loadGitlab = lazyModule<GitlabModuleApi>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('../gitlab-driver/gitlab-change-request-driver')
    : loadGitlabModule(),
)
