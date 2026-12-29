import * as NodeSocket from '@effect/platform-node/NodeSocket'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as ChildProcessSpawnerModule from 'effect/process/ChildProcessSpawner'
import type * as Scope from 'effect/Scope'
import * as ScopeModule from 'effect/Scope'
import * as Semaphore from 'effect/Semaphore'
import * as Stream from 'effect/Stream'
import * as FileSystemModule from 'effect/FileSystem'
import * as browserPreviewAutomationTypes from '@shared/types/browser-preview-automation'
import * as inlineVisualization from '@shared/utils/inline-visualization'
import * as localNetworkAddress from '@shared/utils/local-network-address'
import { isObjectValue } from '@shared/utils/object-shape'
import * as cliError from '../../cli-error'
import * as env from '../../env'
import * as childRuntime from '../../host-shell/child-runtime'
import * as logger from '../../logger'
import * as inlineVisualizationFrameDocument from '../../inline-visualization-frame-document'
import { platformPath } from '../../platform/platform-services'
import * as dnsLookup from '../../platform/dns-lookup'
import * as localNetworkRequestCheck from '../../platform/local-network-request-check'
import * as browserPreviewAutomationPort from '../../ports/browser-preview-automation-service'
import {
  BrowserPreviewActionRefusedError,
  type BrowserPreviewAutomationServiceShape,
} from '../../ports/browser-preview-automation-service'
import type { SettingsServiceShape } from '../../services/settings-service'
import * as asarUnpackedPath from '../../utils/asar-unpacked-path'
import { lazyModule } from '../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import * as agentExpression from '../browser-preview/browser-preview-agent-expression'
import * as pageFunctions from '../browser-preview/browser-preview-automation-page-functions'
import * as pageInputs from '../browser-preview/browser-preview-automation-page-inputs'
import * as pageResults from '../browser-preview/browser-preview-automation-page-results'
import * as validation from '../browser-preview/browser-preview-automation-validation'
import * as automationEffects from '../browser-preview/browser-preview-automation-effects'
import type * as HostBrowserApiModule from './host-browser-api'
import type {
  VisualizationCheckEngineDependencies,
  VisualizationCheckEngineRequest,
} from './visualization-check-engine'
import * as hashing from '../platform/hashing'
import * as packageResolution from '../platform/package-resolution'
import * as installPaths from './host-browser-install-paths'
import { HOST_BROWSER_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'
import { type HostBrowserPeers } from './host-browser-module-file'

const moduleLogger = logger.createLogger('host-browser/module')

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What the main bundle calls of the Session Host browser (host-browser-api.ts). */
export type HostBrowserApi = typeof HostBrowserApiModule

/** What the emitted file exports (host-browser-module-entry.ts). */
interface HostBrowserModule {
  readonly loadHostBrowser: (peers: HostBrowserPeers) => Promise<HostBrowserApi>
}

/**
 * The main bundle's own modules the emitted file imports (host-browser-module-file.ts), handed
 * over so the headless browser refuses with the same error class the agent tools read and reads
 * the same notices service they provide. Effect is handed over member by member: a namespace
 * would keep all of it in every process's startup bundle.
 */
const HOST_BROWSER_PEERS: HostBrowserPeers = {
  'src/main/adapters/browser-preview/browser-preview-agent-expression.ts': agentExpression,
  'src/main/adapters/browser-preview/browser-preview-automation-page-functions.ts': pageFunctions,
  'src/main/adapters/browser-preview/browser-preview-automation-page-inputs.ts': pageInputs,
  'src/main/adapters/browser-preview/browser-preview-automation-page-results.ts': pageResults,
  'src/main/adapters/browser-preview/browser-preview-automation-validation.ts': validation,
  'src/main/adapters/browser-preview/browser-preview-automation-effects.ts': automationEffects,
  'src/main/adapters/host-browser/host-browser-install-paths.ts': installPaths,
  'src/main/adapters/platform/hashing.ts': hashing,
  'src/main/adapters/platform/package-resolution.ts': packageResolution,
  'src/main/cli-error.ts': cliError,
  'src/main/host-shell/child-runtime.ts': childRuntime,
  'src/main/env.ts': env,
  'src/main/inline-visualization-frame-document.ts': inlineVisualizationFrameDocument,
  'src/main/platform/dns-lookup.ts': dnsLookup,
  'src/main/platform/local-network-request-check.ts': localNetworkRequestCheck,
  'src/shared/utils/inline-visualization.ts': inlineVisualization,
  'src/shared/utils/local-network-address.ts': localNetworkAddress,
  'src/main/logger.ts': logger,
  'src/main/ports/browser-preview-automation-service.ts': browserPreviewAutomationPort,
  'src/main/utils/asar-unpacked-path.ts': asarUnpackedPath,
  'src/shared/types/browser-preview-automation.ts': browserPreviewAutomationTypes,
  '@effect/platform-node/NodeSocket': {
    makeNet: NodeSocket.makeNet,
  },
  'effect/Deferred': {
    await: Deferred.await,
    done: Deferred.done,
    makeUnsafe: Deferred.makeUnsafe,
  },
  'effect/Effect': {
    andThen: Effect.andThen,
    as: Effect.as,
    asVoid: Effect.asVoid,
    catch: Effect.catch,
    ensuring: Effect.ensuring,
    exit: Effect.exit,
    fail: Effect.fail,
    filter: Effect.filter,
    findFirst: Effect.findFirst,
    flatMap: Effect.flatMap,
    forEach: Effect.forEach,
    forever: Effect.forever,
    forkIn: Effect.forkIn,
    gen: Effect.gen,
    ignore: Effect.ignore,
    map: Effect.map,
    mapError: Effect.mapError,
    onInterrupt: Effect.onInterrupt,
    option: Effect.option,
    orElseSucceed: Effect.orElseSucceed,
    promise: Effect.promise,
    runPromise: Effect.runPromise,
    runSync: Effect.runSync,
    scope: Effect.scope,
    scoped: Effect.scoped,
    serviceOption: Effect.serviceOption,
    succeed: Effect.succeed,
    suspend: Effect.suspend,
    sync: Effect.sync,
    tap: Effect.tap,
    tapError: Effect.tapError,
    timeout: Effect.timeout,
    timeoutOption: Effect.timeoutOption,
    timeoutOrElse: Effect.timeoutOrElse,
    tryPromise: Effect.tryPromise,
    void: Effect.void,
  },
  'effect/Exit': { void: Exit.void },
  'effect/FileSystem': { FileSystem: FileSystemModule.FileSystem },
  'effect/Option': {
    isNone: Option.isNone,
    isSome: Option.isSome,
    none: Option.none,
    some: Option.some,
  },
  'effect/Path': { Path: Path.Path },
  'effect/Scope': {
    close: ScopeModule.close,
    make: ScopeModule.make,
    provide: ScopeModule.provide,
  },
  'effect/Semaphore': { makeUnsafe: Semaphore.makeUnsafe, withPermit: Semaphore.withPermit },
  'effect/Stream': {
    decodeText: Stream.decodeText,
    runForEach: Stream.runForEach,
    splitLines: Stream.splitLines,
  },
  'effect/process/ChildProcess': { make: ChildProcess.make },
  'effect/process/ChildProcessSpawner': {
    ChildProcessSpawner: ChildProcessSpawnerModule.ChildProcessSpawner,
  },
}

function isHostBrowserModule(value: unknown): value is HostBrowserModule {
  return (
    isObjectValue(value) &&
    'loadHostBrowser' in value &&
    typeof value.loadHostBrowser === 'function'
  )
}

/** What a browser tool answers when the Host browser module cannot be loaded: nothing ran. */
export const HOST_BROWSER_UNAVAILABLE =
  "OpenWaggle could not load the Session Host's headless browser, so the browser action did not run. Reinstall OpenWaggle if this keeps happening."

/** The emitted file, beside the main bundle. */
function builtFile() {
  return platformPath().join(__dirname, HOST_BROWSER_MODULE_FILE_NAME)
}

/**
 * Loads the emitted Session Host browser module from beside the main bundle, writing its compile
 * cache entry after the load (main-lazy-module-file.ts), and hands it the peers.
 */
export async function loadHostBrowserModule(
  file: string = builtFile(),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'Session Host browser module', is: isHostBrowserModule },
    runtime,
  )
  return loaded.loadHostBrowser(HOST_BROWSER_PEERS)
}

/**
 * The Session Host browser, loaded on its first use: a browser tool call with no desktop app
 * connected, or `openwaggle browser`. A built app keeps it in a file of its own beside the main
 * bundle, so no process reads or compiles it at startup; the build sets `__OW_MAIN_LAZY_MODULES__`
 * and so drops the import below from the main bundle. Anything else that runs this source, such as
 * a test, imports the module the file is built from. A load that fails rejects and is tried again
 * on the next call.
 */
export const loadHostBrowser = lazyModule<HostBrowserApi>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('./host-browser-api')
    : loadHostBrowserModule(),
)

type HostHeadlessBrowser = Effect.Success<ReturnType<HostBrowserApi['makeHostHeadlessBrowser']>>

/**
 * The Host's headless browser as the agent's browser tools reach it: nothing loads until the first
 * call, which loads the module and builds the browser in the caller's scope and services. A build
 * that fails answers that call with `HOST_BROWSER_UNAVAILABLE` and is tried again on the next.
 */
export function makeLazyHostHeadlessBrowser(input: {
  readonly root: () => string
  readonly settings: SettingsServiceShape
  readonly load?: () => Promise<HostBrowserApi>
}) {
  return Effect.gen(function* () {
    const context = yield* Effect.context<
      FileSystem.FileSystem | Path.Path | ChildProcessSpawner | Scope.Scope
    >()
    const load = input.load ?? loadHostBrowser
    const browser = lazyModule<HostHeadlessBrowser>(async () => {
      const api = await load()
      return Effect.runPromiseWith(context)(
        api.makeHostHeadlessBrowser({ root: input.root(), settings: input.settings }),
      )
    })
    let started = false
    const service: Effect.Effect<BrowserPreviewAutomationServiceShape, Error> = Effect.tryPromise({
      try: () => {
        started = true
        return browser().then((built) => built.service)
      },
      catch: (cause) => {
        moduleLogger.warn('The Session Host browser could not start', {
          error: cause instanceof Error ? cause.message : String(cause),
        })
        return new BrowserPreviewActionRefusedError(HOST_BROWSER_UNAVAILABLE)
      },
    })
    /**
     * A Visualization check on the Host's headless browser (ADR 0111): loads the module and builds
     * the browser on first use, like the agent's browser tools, and shares their one browser.
     */
    const checkVisualization = async (
      request: VisualizationCheckEngineRequest,
      readSource: VisualizationCheckEngineDependencies['readSource'],
    ) => {
      started = true
      const [api, built] = await Promise.all([load(), browser()])
      return api
        .makeVisualizationCheckEngine({
          acquireBrowser: built.acquireVisualizationBrowser,
          readSource,
        })
        .check(request)
    }
    const close = Effect.suspend(() =>
      started
        ? Effect.promise(() => browser().catch(() => null)).pipe(
            Effect.flatMap((built) => (built === null ? Effect.void : built.close())),
          )
        : Effect.void,
    )
    return { service, close, checkVisualization }
  })
}
