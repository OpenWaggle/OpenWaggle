import { match, matchBy } from '@openwaggle/ts-match'
import { decodeUnknownResult, Schema } from '@shared/schema'
import { CHANGE_REQUEST_MERGE_METHODS } from '@shared/types/change-request'
import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { changeRequestChecksState } from '@shared/types/change-request-hosted'
import { sourceControlCliForProvider } from '@shared/types/source-control'
import * as objectShape from '@shared/utils/object-shape'
import { sectionPath } from '@shared/utils/git-patch-paths'
import { redactSensitiveText } from '@shared/utils/redact'
import { isBinarySection, patchSections } from '@shared/utils/turn-diff-parse'
import { isSuccess } from 'effect/Result'
import { createLogger } from '../../../logger'
import * as platformServices from '../../../platform/platform-services'
import { lazyModule } from '../../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { TANSTACK_SOURCE_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { sha256 } from '../../platform/hashing'
import type * as TanstackSourceApiModule from '../tanstack-source-driver/tanstack-source-change-requests'
import type { TanstackSourcePeers } from './tanstack-source-module-file'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What the main bundle calls of the TanStack Source module (tanstack-source-change-requests.ts). */
export type TanstackSourceModuleApi = typeof TanstackSourceApiModule

/** What the emitted file exports (tanstack-source-module-entry.ts). */
interface TanstackSourceModule {
  readonly loadTanstackSource: (peers: TanstackSourcePeers) => Promise<TanstackSourceModuleApi>
}

/**
 * The main bundle's own modules the emitted file imports (tanstack-source-module-file.ts), each
 * with only the members the driver reads: a whole namespace would keep every export of its file in
 * the main bundle. The integration test of the emitted file keeps these lists equal to them.
 */
const TANSTACK_SOURCE_PEERS: TanstackSourcePeers = {
  'src/main/adapters/platform/hashing.ts': { sha256 },
  'src/main/logger.ts': { createLogger },
  'src/shared/schema.ts': {
    decodeUnknownResult,
    Schema: {
      Array: Schema.Array,
      Boolean: Schema.Boolean,
      Literal: Schema.Literal,
      Literals: Schema.Literals,
      NullOr: Schema.NullOr,
      Number: Schema.Number,
      optionalKey: Schema.optionalKey,
      String: Schema.String,
      Struct: Schema.Struct,
      Union: Schema.Union,
      Unknown: Schema.Unknown,
    },
  },
  'src/shared/types/change-request.ts': { CHANGE_REQUEST_MERGE_METHODS },
  'src/shared/types/change-request-driver.ts': { NO_CHANGE_REQUEST_CAPABILITIES },
  'src/shared/types/change-request-hosted.ts': { changeRequestChecksState },
  'src/shared/types/source-control.ts': { sourceControlCliForProvider },
  'src/shared/utils/git-patch-paths.ts': { sectionPath },
  'src/shared/utils/redact.ts': { redactSensitiveText },
  'src/shared/utils/turn-diff-parse.ts': { isBinarySection, patchSections },
  '@openwaggle/ts-match': { match, matchBy },
  'effect/Result': { isSuccess },
}

function isTanstackSourceModule(value: unknown): value is TanstackSourceModule {
  return (
    objectShape.isObjectValue(value) &&
    'loadTanstackSource' in value &&
    typeof value.loadTanstackSource === 'function'
  )
}

function builtFile() {
  return platformServices.platformPath().join(__dirname, TANSTACK_SOURCE_MODULE_FILE_NAME)
}

/** Loads the emitted module from beside the main bundle and hands it the peers. */
export async function loadTanstackSourceModule(
  file: string = builtFile(),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'TanStack Source module', is: isTanstackSourceModule },
    runtime,
  )
  return loaded.loadTanstackSource(TANSTACK_SOURCE_PEERS)
}

/**
 * The TanStack Source client and driver, loaded on their first use. A built app keeps them in a
 * file of their own beside the main bundle; the build sets `__OW_MAIN_LAZY_MODULES__` and so drops
 * the import below. Anything else that runs this source, such as a test, imports the module itself.
 */
export const loadTanstackSource = lazyModule<TanstackSourceModuleApi>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('../tanstack-source-driver/tanstack-source-change-requests')
    : loadTanstackSourceModule(),
)
