import { match, matchBy } from '@openwaggle/ts-match'
import { decodeUnknownResult, Schema } from '@shared/schema'
import * as changeRequestTypes from '@shared/types/change-request'
import * as changeRequestDriverTypes from '@shared/types/change-request-driver'
import * as changeRequestHostedTypes from '@shared/types/change-request-hosted'
import * as sourceControlTypes from '@shared/types/source-control'
import * as objectShape from '@shared/utils/object-shape'
import * as gitPatchPaths from '@shared/utils/git-patch-paths'
import * as redact from '@shared/utils/redact'
import * as turnDiffParse from '@shared/utils/turn-diff-parse'
import { isSuccess } from 'effect/Result'
import * as logger from '../../../logger'
import * as platformServices from '../../../platform/platform-services'
import { lazyModule } from '../../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import * as hashing from '../../platform/hashing'
import type * as TanstackSourceApiModule from '../tanstack-source-driver/tanstack-source-change-requests'
import {
  TANSTACK_SOURCE_MODULE_FILE_NAME,
  type TanstackSourcePeers,
} from './tanstack-source-module-file'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined
/** Set by the build (`main-lazy-module-define.ts`): true in the standalone commands' bundle. */
declare const __OW_STANDALONE_COMMANDS__: boolean | undefined

/**
 * A standalone command (`cli-main.js`, ADR 0095) never reads a TanStack Source request: `run`,
 * `sessions` and `hive` hand their work to the Session Host, and the others serve no window, no
 * Settings and no watch. Its bundle refuses the load, so it holds neither the peers below nor the
 * diff parsers only the driver reads of them (`git-patch-paths.ts`, `turn-diff-parse.ts`).
 */
const STANDALONE = typeof __OW_STANDALONE_COMMANDS__ !== 'undefined' && __OW_STANDALONE_COMMANDS__

/** Why a standalone command's load of the module fails; the driver then answers unavailable. */
export const TANSTACK_SOURCE_STANDALONE_REFUSAL =
  'A standalone openwaggle command reads no TanStack Source requests; the Session Host does.'

/** What the main bundle calls of the TanStack Source module (tanstack-source-change-requests.ts). */
export type TanstackSourceModuleApi = typeof TanstackSourceApiModule

/** What the emitted file exports (tanstack-source-module-entry.ts). */
interface TanstackSourceModule {
  readonly loadTanstackSource: (peers: TanstackSourcePeers) => Promise<TanstackSourceModuleApi>
}

/**
 * The main bundle's own modules the emitted file imports (tanstack-source-module-file.ts). A
 * package namespace is handed over member by member, as for the GitHub module; the integration
 * test of the emitted file keeps these lists equal to what the driver reads.
 */
const TANSTACK_SOURCE_PEERS: TanstackSourcePeers = {
  'src/main/adapters/platform/hashing.ts': hashing,
  'src/main/logger.ts': logger,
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
  'src/shared/types/change-request.ts': changeRequestTypes,
  'src/shared/types/change-request-driver.ts': changeRequestDriverTypes,
  'src/shared/types/change-request-hosted.ts': changeRequestHostedTypes,
  'src/shared/types/source-control.ts': sourceControlTypes,
  'src/shared/utils/git-patch-paths.ts': gitPatchPaths,
  'src/shared/utils/redact.ts': redact,
  'src/shared/utils/turn-diff-parse.ts': turnDiffParse,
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
 * A standalone command refuses it (`STANDALONE`).
 */
export const loadTanstackSource = lazyModule<TanstackSourceModuleApi>(async () =>
  STANDALONE
    ? Promise.reject(new Error(TANSTACK_SOURCE_STANDALONE_REFUSAL))
    : typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
      ? import('../tanstack-source-driver/tanstack-source-change-requests')
      : loadTanstackSourceModule(),
)
