import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { type Schema, safeDecodeUnknown } from '@shared/schema'
import {
  extensionDirectoryInputSchema,
  extensionInstallInputSchema,
  extensionListInstalledInputSchema,
  extensionUninstallInputSchema,
  extensionUpdateInputSchema,
} from '@shared/schemas/extension-install'
import type { ExtensionInstallScope } from '@shared/types/extension-install'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import {
  HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS,
  type HostUiExtensionInstallChannel,
} from '@shared/types/host-ui-revision-39'
import * as Effect from 'effect/Effect'
import { match } from '@diegogbrisa/ts-match'
import type { ExtensionPackageScope } from '../extensions/types'
import {
  installExtension,
  listInstalledExtensions,
  uninstallExtension,
  updateExtensions,
} from './extension-install-service'
import { readExtensionDirectory } from './extension-directory-service'
import { resolveExtensionInstallProject } from './extension-install-project'
import { dispatchHostUiExtensionOperation } from './host-ui-extension-dispatcher'
import { isMcpHostUiChannel } from './host-ui-mcp-operation-dispatcher'
import { oneInput } from './host-ui-operation-validation'
import { recordUsageStatisticsObservation } from './usage-statistics-recording'

/**
 * The Host UI channels of extension installs (issue #671): the desktop app's install box and
 * `openwaggle extensions install|list|update|remove`, which a local-machine caller may use.
 */

export function isHostUiExtensionInstallChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiExtensionInstallChannel {
  return HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS.some((candidate) => candidate === channel)
}

function decode<A, I>(schema: Schema.Codec<A, I>, value: unknown) {
  const decoded = safeDecodeUnknown(schema, value)
  return decoded.success
    ? Effect.succeed(decoded.data)
    : Effect.fail(new Error(`Invalid extension install request: ${decoded.issues.join('; ')}`))
}

/**
 * The scope with its project path resolved to the root of the open project that contains it, as
 * the file system spells it.
 */
function validateScope(scope: ExtensionInstallScope) {
  return Effect.gen(function* () {
    if (scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND) {
      const global: ExtensionPackageScope = { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND }
      return global
    }
    if (scope.projectPath.trim().length === 0) {
      return yield* Effect.fail(new Error('A project install needs the project folder.'))
    }
    const projectPath = yield* resolveExtensionInstallProject(scope.projectPath)
    const project: ExtensionPackageScope = {
      kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
      projectPath,
    }
    return project
  })
}

function install(raw: unknown) {
  return Effect.gen(function* () {
    const input = yield* decode(extensionInstallInputSchema, raw)
    const scope = yield* validateScope(input.scope)
    return yield* installExtension({
      source: input.source,
      scope,
      ...(input.workingDirectory === undefined ? {} : { workingDirectory: input.workingDirectory }),
    })
  })
}

function update(raw: unknown) {
  return Effect.gen(function* () {
    const input = yield* decode(extensionUpdateInputSchema, raw)
    const scope = yield* validateScope(input.scope)
    return yield* updateExtensions({
      scope,
      ...(input.extensionId === undefined ? {} : { extensionId: input.extensionId }),
    })
  })
}

function uninstall(raw: unknown) {
  return Effect.gen(function* () {
    const input = yield* decode(extensionUninstallInputSchema, raw)
    const scope = yield* validateScope(input.scope)
    return yield* uninstallExtension({ scope, extensionId: input.extensionId })
  })
}

function listInstalled(raw: unknown) {
  return Effect.gen(function* () {
    const input = yield* decode(extensionListInstalledInputSchema, raw)
    const scope = yield* validateScope(input.scope)
    return yield* listInstalledExtensions({ scope })
  })
}

function directory(raw: unknown) {
  return Effect.gen(function* () {
    const input = yield* decode(extensionDirectoryInputSchema, raw)
    if (input.browsing === true) {
      // Browse was shown: count it, and answer from what the Host has, never from openwaggle.ai.
      yield* recordUsageStatisticsObservation({ kind: 'feature', flag: 'extensions_browsed' })
      return yield* readExtensionDirectory({ fetch: 'never' })
    }
    return yield* readExtensionDirectory({
      fetch: input.refresh === true ? 'always' : 'when-stale',
    })
  })
}

export function dispatchHostUiExtensionInstallOperation(
  channel: HostUiExtensionInstallChannel,
  args: readonly unknown[],
) {
  return match(channel)
    .with('extensions:install', () => oneInput(args, install))
    .with('extensions:update', () => oneInput(args, update))
    .with('extensions:uninstall', () => oneInput(args, uninstall))
    .with('extensions:list-installed', () => oneInput(args, listInstalled))
    .with('extensions:directory', () => oneInput(args, directory))
    .exhaustive()
}

/** Every `extensions:*` channel: the install channels here, the others in their dispatcher. */
export function dispatchHostUiExtensionChannel(
  channel: Extract<HostBackedGuiChannel, `extensions:${string}`>,
  args: readonly unknown[],
) {
  return isHostUiExtensionInstallChannel(channel)
    ? dispatchHostUiExtensionInstallOperation(channel, args)
    : dispatchHostUiExtensionOperation(channel, args)
}

/**
 * Whether `caller` may use `channel`: the desktop app may use every Host UI channel, and a
 * local-machine caller without a profile the MCP and extension install channels, which
 * `openwaggle mcp` and `openwaggle extensions` use.
 */
export function isGuiOrLocalMachineCliCaller(
  caller: LocalSessionCallerIdentity,
  channel: HostBackedGuiChannel,
) {
  if (caller.callerId === 'gui:local-user') return true
  return (
    (isMcpHostUiChannel(channel) || isHostUiExtensionInstallChannel(channel)) &&
    caller.profileAuthority === undefined &&
    caller.callerId.startsWith('local-user:')
  )
}
