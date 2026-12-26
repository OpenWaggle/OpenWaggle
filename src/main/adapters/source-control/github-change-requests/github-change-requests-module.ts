import { match, matchBy } from '@openwaggle/ts-match'
import { decodeUnknownResult, getParseIssuePaths, Schema, safeDecodeUnknown } from '@shared/schema'
import { jsonObjectSchema } from '@shared/schemas/validation'
import * as changeRequestTypes from '@shared/types/change-request'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import * as changeRequestDriverTypes from '@shared/types/change-request-driver'
import * as changeRequestHostedTypes from '@shared/types/change-request-hosted'
import * as sourceControlTypes from '@shared/types/source-control'
import * as objectShape from '@shared/utils/object-shape'
import * as redact from '@shared/utils/redact'
import { isSuccess } from 'effect/Result'
import * as logger from '../../../logger'
import * as platformServices from '../../../platform/platform-services'
import type { ChangeRequestService } from '../../../services/source-control/change-request-service'
import type { ChangeRequestChangeListener } from '../../../services/source-control/change-request-service-changes'
import type { ChangeRequestReadListener } from '../../../services/source-control/change-request-service-core'
import * as cliHostConfig from '../../../services/source-control/cli-host-config'
import * as providerCredentialText from '../../../services/source-control/provider-credential-text'
import * as sourceControlEnvironment from '../../../services/source-control/source-control-environment'
import { lazyModule } from '../../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import * as hashing from '../../platform/hashing'
import * as cliRunner from '../cli-runner'
import * as repositoryContext from '../repository-context'
import type * as GithubChangeRequestsApiModule from './github-change-requests-api'
import {
  GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME,
  type GithubChangeRequestsPeers,
} from './github-change-requests-module-file'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What the main bundle calls of the GitHub change-request module (github-change-requests-api.ts). */
export type GithubChangeRequestsApi = typeof GithubChangeRequestsApiModule
export type LazyGithubChangeRequestsOptions =
  GithubChangeRequestsApiModule.GithubChangeRequestsOptions

/** What the emitted file exports (github-change-requests-module-entry.ts). */
interface GithubChangeRequestsModule {
  readonly loadGithubChangeRequests: (
    peers: GithubChangeRequestsPeers,
  ) => Promise<GithubChangeRequestsApi>
}

/**
 * The main bundle's own modules the emitted file imports (github-change-requests-module-file.ts).
 * A module that re-exports a package namespace (`@shared/schema`'s `Schema`) and each package is
 * handed over member by member, so the main bundle keeps only what the driver reads instead of the
 * whole namespace (Effect Schema's alone is about 250 KB of every process's startup). The
 * integration test of the emitted file keeps these lists equal to what the driver reads.
 */
const GITHUB_CHANGE_REQUESTS_PEERS: GithubChangeRequestsPeers = {
  'src/main/adapters/platform/hashing.ts': hashing,
  'src/main/adapters/source-control/cli-runner.ts': cliRunner,
  'src/main/adapters/source-control/repository-context.ts': repositoryContext,
  'src/main/logger.ts': logger,
  'src/main/services/source-control/cli-host-config.ts': cliHostConfig,
  'src/main/services/source-control/provider-credential-text.ts': providerCredentialText,
  'src/main/services/source-control/source-control-environment.ts': sourceControlEnvironment,
  'src/shared/schema.ts': {
    decodeUnknownResult,
    getParseIssuePaths,
    safeDecodeUnknown,
    Schema: {
      Array: Schema.Array,
      Boolean: Schema.Boolean,
      Literal: Schema.Literal,
      NullOr: Schema.NullOr,
      Number: Schema.Number,
      optionalKey: Schema.optionalKey,
      String: Schema.String,
      Struct: Schema.Struct,
      Union: Schema.Union,
      Unknown: Schema.Unknown,
    },
  },
  'src/shared/schemas/validation.ts': { jsonObjectSchema },
  'src/shared/types/change-request.ts': changeRequestTypes,
  'src/shared/types/change-request-driver.ts': changeRequestDriverTypes,
  'src/shared/types/change-request-hosted.ts': changeRequestHostedTypes,
  'src/shared/types/source-control.ts': sourceControlTypes,
  'src/shared/utils/object-shape.ts': objectShape,
  'src/shared/utils/redact.ts': redact,
  '@openwaggle/ts-match': { match, matchBy },
  'effect/Result': { isSuccess },
}

function isGithubChangeRequestsModule(value: unknown): value is GithubChangeRequestsModule {
  return (
    objectShape.isObjectValue(value) &&
    'loadGithubChangeRequests' in value &&
    typeof value.loadGithubChangeRequests === 'function'
  )
}

/** What a change-request call answers when the module cannot be loaded. */
export const GITHUB_CHANGE_REQUESTS_UNAVAILABLE =
  'OpenWaggle could not load its pull and merge request support. Reinstall OpenWaggle if this keeps happening.'

function builtFile() {
  return platformServices.platformPath().join(__dirname, GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME)
}

/** Loads the emitted module from beside the main bundle and hands it the peers. */
export async function loadGithubChangeRequestsModule(
  file: string = builtFile(),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'GitHub change-request module', is: isGithubChangeRequestsModule },
    runtime,
  )
  return loaded.loadGithubChangeRequests(GITHUB_CHANGE_REQUESTS_PEERS)
}

/**
 * The GitHub client and driver, loaded on their first use. A built app keeps them in a file of
 * their own beside the main bundle; the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the
 * import below. Anything else that runs this source, such as a test, imports the module itself.
 */
export const loadGithubChangeRequests = lazyModule<GithubChangeRequestsApi>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('./github-change-requests-api')
    : loadGithubChangeRequestsModule(),
)

/** What a change-request call answers when the module cannot be loaded. */
function unavailable() {
  const failure: ChangeRequestFailure = {
    ok: false,
    code: 'unknown',
    message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
  }
  return failure
}

/** What the main bundle calls of the change-request service; the rest stays in the module. */
export type LazyChangeRequestService = Pick<
  ChangeRequestService,
  | 'list'
  | 'summary'
  | 'detail'
  | 'checks'
  | 'activity'
  | 'checkLogs'
  | 'viewer'
  | 'findForBranch'
  | 'findForForkHead'
  | 'forkParent'
  | 'create'
  | 'runAction'
  | 'invalidateAll'
  | 'onRead'
  | 'onAnyChange'
> & {
  /** Loads the module and builds the service, so a caller about to write learns it cannot. */
  readonly ready: () => Promise<ChangeRequestOutcome<null>>
  /** `holdLiveEvents` of the built service; nothing until a call has built it. */
  readonly holdLiveEvents: ChangeRequestService['holdLiveEvents']
  /** `readsWithoutCheckout` of the built service; null until a call has built it. */
  readonly readsWithoutCheckout: (provider: string) => boolean | null
  /** Any call of the service, such as the agent's pull request tools make; loads it first. */
  readonly use: <T>(
    run: (service: ChangeRequestService) => Promise<ChangeRequestOutcome<T>>,
  ) => Promise<ChangeRequestOutcome<T>>
}

/** Tells each listener; one that throws never stops the others or the read that fed them. */
function fanOut<T>(listeners: ReadonlySet<(value: T) => void>, value: T) {
  for (const listener of [...listeners]) {
    try {
      listener(value)
    } catch {
      // The service already isolates its own listeners; this keeps the fan-out as strict.
    }
  }
}

/**
 * The change-request service, built in the emitted module on its first call (ADR 0098). Its cache,
 * drivers and GitHub client stay out of the main bundle until a change request is read or written.
 * Listeners added before the module loads hear everything after it does; dropping the cache before
 * then drops nothing, since nothing was read.
 */
export function lazyChangeRequestService(build: () => Promise<ChangeRequestService>) {
  let current: ChangeRequestService | null = null
  const readListeners = new Set<ChangeRequestReadListener>()
  const changeListeners = new Set<ChangeRequestChangeListener>()
  const instance = lazyModule(async () => {
    const service = await build()
    service.onRead((read) => fanOut(readListeners, read))
    service.onAnyChange((change) => fanOut(changeListeners, change))
    current = service
    return service
  })

  async function forward<T>(
    run: (service: ChangeRequestService) => Promise<ChangeRequestOutcome<T>>,
  ) {
    let service: ChangeRequestService
    try {
      service = await instance()
    } catch (error) {
      logger
        .createLogger('github-change-requests')
        .warn('Could not load the change-request service', {
          error: error instanceof Error ? error.message : String(error),
        })
      return unavailable()
    }
    return run(service)
  }

  const lazy: LazyChangeRequestService = {
    list: (...args) => forward((service) => service.list(...args)),
    summary: (...args) => forward((service) => service.summary(...args)),
    detail: (...args) => forward((service) => service.detail(...args)),
    checks: (...args) => forward((service) => service.checks(...args)),
    activity: (...args) => forward((service) => service.activity(...args)),
    checkLogs: (...args) => forward((service) => service.checkLogs(...args)),
    viewer: (...args) => forward((service) => service.viewer(...args)),
    findForBranch: (...args) => forward((service) => service.findForBranch(...args)),
    findForForkHead: (...args) => forward((service) => service.findForForkHead(...args)),
    forkParent: (...args) => forward((service) => service.forkParent(...args)),
    create: (...args) => forward((service) => service.create(...args)),
    runAction: (...args) => forward((service) => service.runAction(...args)),
    invalidateAll: () => current?.invalidateAll(),
    holdLiveEvents: (target, ms) => current?.holdLiveEvents(target, ms),
    readsWithoutCheckout: (provider) => current?.readsWithoutCheckout(provider) ?? null,
    ready: () => forward(async () => ({ ok: true, value: null })),
    use: forward,
    onRead: (listener) => {
      readListeners.add(listener)
      return () => {
        readListeners.delete(listener)
      }
    },
    onAnyChange: (listener) => {
      changeListeners.add(listener)
      return () => {
        changeListeners.delete(listener)
      }
    },
  }
  return lazy
}
