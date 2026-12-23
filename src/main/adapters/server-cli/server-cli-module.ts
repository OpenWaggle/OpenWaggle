import * as Effect from 'effect/Effect'
import * as FileSystemModule from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawnerModule from 'effect/process/ChildProcessSpawner'
import * as Stream from 'effect/Stream'
import { LOCAL_UPDATE_CONTRACT_VERSION } from '@shared/types/local-update'
import { isUpdateChannel } from '@shared/types/update-channel'
import { isObjectValue } from '@shared/utils/object-shape'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../application-cli-arguments'
import { CliError, CLI_EXIT, cliExitCodeForKind } from '../../cli-error'
import { writeCliStdout } from '../../cli-stdout'
import { CommandCliUsageError, validateCommandCliOptions } from '../../command-cli-option-contract'
import { readLiveEnv } from '../../env'
import { stopHostForUpdate } from '../../host-cli'
import { HOST_BOOT_FILE_NAME, SESSION_HOST_SERVICE_SWITCH } from '../../host-main-file'
import { appPaths } from '../../host-shell/app-paths'
import { openPromptTerminal } from '../../host-update-prompt'
import {
  assertCliAgentMayUseOwnerAuthority,
  createLocalSessionCliClientInput,
} from '../../local-session-cli-client'
import { hasFlag, option, parseMcpCliArguments } from '../../mcp-cli-arguments'
import { PlatformServicesLive, platformPath } from '../../platform/platform-services'
import {
  compareReleaseVersions,
  isReleaseVersion,
  newestEligibleRelease,
} from '../../release-versions'
import {
  LEGACY_MANAGED_CLI_SHIM_MARKER,
  MANAGED_CLI_SHIM_MARKER,
} from '../../services/cli-shim-content'
import { executeLocalSessionCommand } from '../../session-host/local-session-client'
import { sessionsCliResponseText, writeSessionsCliError } from '../../sessions-cli-output'
import { defaultStatusCliDependencies, probeRunningHost } from '../../status-cli'
import { lazyModule } from '../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { createPiProviderCliRuntime } from '../pi/pi-provider-cli'
import { sha256Hasher } from '../platform/hashing'
import {
  currentUserInfo,
  homeDirectory,
  osPlatform,
  processCredentials,
  temporaryDirectory,
} from '../platform/platform-info'
import { askSecretLine, openLinePrompt } from '../terminal-io/terminal-io'
import type * as ServerCliApiModule from './server-cli-api'
import { SERVER_CLI_MODULE_FILE_NAME, type ServerCliPeers } from './server-cli-module-file'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

export type ServerCliApi = typeof ServerCliApiModule

interface ServerCliModule {
  readonly loadServerCli: (peers: ServerCliPeers) => Promise<ServerCliApi>
}

const SERVER_CLI_PEERS: ServerCliPeers = {
  'src/main/adapters/pi/pi-provider-cli.ts': { createPiProviderCliRuntime },
  'src/main/adapters/platform/hashing.ts': { sha256Hasher },
  'src/main/adapters/platform/platform-info.ts': {
    currentUserInfo,
    homeDirectory,
    osPlatform,
    processCredentials,
    temporaryDirectory,
  },
  'src/main/adapters/terminal-io/terminal-io.ts': { askSecretLine, openLinePrompt },
  'src/main/application-cli-arguments.ts': { HOST_NODE_EXPOSE_GC_OPTION },
  'src/main/cli-error.ts': { CliError, CLI_EXIT, cliExitCodeForKind },
  'src/main/cli-stdout.ts': { writeCliStdout },
  'src/main/command-cli-option-contract.ts': {
    CommandCliUsageError,
    validateCommandCliOptions,
  },
  'src/main/env.ts': { readLiveEnv },
  'src/main/host-cli.ts': { stopHostForUpdate },
  'src/main/host-main-file.ts': { HOST_BOOT_FILE_NAME, SESSION_HOST_SERVICE_SWITCH },
  'src/main/host-shell/app-paths.ts': { appPaths },
  'src/main/host-update-prompt.ts': { openPromptTerminal },
  'src/main/local-session-cli-client.ts': {
    assertCliAgentMayUseOwnerAuthority,
    createLocalSessionCliClientInput,
  },
  'src/main/mcp-cli-arguments.ts': { hasFlag, option, parseMcpCliArguments },
  'src/main/platform/platform-services.ts': { PlatformServicesLive },
  'src/main/release-versions.ts': {
    compareReleaseVersions,
    isReleaseVersion,
    newestEligibleRelease,
  },
  'src/main/services/cli-shim-content.ts': {
    LEGACY_MANAGED_CLI_SHIM_MARKER,
    MANAGED_CLI_SHIM_MARKER,
  },
  'src/main/session-host/local-session-client.ts': { executeLocalSessionCommand },
  'src/main/sessions-cli-output.ts': { sessionsCliResponseText, writeSessionsCliError },
  'src/main/status-cli.ts': { defaultStatusCliDependencies, probeRunningHost },
  'src/shared/types/local-update.ts': { LOCAL_UPDATE_CONTRACT_VERSION },
  'src/shared/types/update-channel.ts': { isUpdateChannel },
  'effect/Effect': {
    all: Effect.all,
    as: Effect.as,
    catch: Effect.catch,
    ensuring: Effect.ensuring,
    fail: Effect.fail,
    flatMap: Effect.flatMap,
    gen: Effect.gen,
    ignore: Effect.ignore,
    map: Effect.map,
    mapError: Effect.mapError,
    orElseSucceed: Effect.orElseSucceed,
    promise: Effect.promise,
    provide: Effect.provide,
    runPromise: Effect.runPromise,
    scoped: Effect.scoped,
    succeed: Effect.succeed,
    tapError: Effect.tapError,
    timeout: Effect.timeout,
    timeoutOption: Effect.timeoutOption,
    tryPromise: Effect.tryPromise,
  },
  'effect/FileSystem': { FileSystem: FileSystemModule.FileSystem },
  'effect/Path': { Path: Path.Path },
  'effect/Stream': {
    decodeText: Stream.decodeText,
    mkString: Stream.mkString,
  },
  'effect/process/ChildProcess': { make: ChildProcess.make },
  'effect/process/ChildProcessSpawner': {
    ChildProcessSpawner: ChildProcessSpawnerModule.ChildProcessSpawner,
  },
}

function isServerCliModule(value: unknown): value is ServerCliModule {
  return (
    isObjectValue(value) && 'loadServerCli' in value && typeof value.loadServerCli === 'function'
  )
}

function builtFile() {
  return platformPath().join(__dirname, SERVER_CLI_MODULE_FILE_NAME)
}

export async function loadServerCliModule(
  file: string = builtFile(),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'server CLI module', is: isServerCliModule },
    runtime,
  )
  return loaded.loadServerCli(SERVER_CLI_PEERS)
}

export const loadServerCli = lazyModule<ServerCliApi>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('./server-cli-api')
    : loadServerCliModule(),
)
