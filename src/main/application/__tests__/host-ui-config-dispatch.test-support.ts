/**
 * Drives a Pi or project configuration channel through `dispatchHostUiRequest` with the Host
 * services those operations reach, over real files (ADR 0079, package G). The component tier runs
 * it with no main setup file, so it installs the platform services itself, before the main
 * modules it loads (ADR 0089).
 */
import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { toHostUiJsonValue } from '@shared/host-ui-json'
import { decodeUnknownOrThrow } from '@shared/schema'
import { hostUiV1RequestSchema } from '@shared/schemas/host-ui-protocol'
import type { HOST_UI_REVISION_35_CONFIG_CHANNELS } from '@shared/types/host-ui-machine-channels/config'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { LazyProjectSyntaxCatalogReaderLive } from '../../adapters/lazy-project-syntax-catalog-reader'
import { PiSessionTreePreferencesLive } from '../../adapters/pi/pi-session-tree-preferences-service'
import { LazyPiUsageCostScannerLive } from '../../adapters/pi/usage-cost/lazy-pi-usage-cost-scanner'
import { SettingsWagglePresetsRepositoryLive } from '../../adapters/settings-waggle-presets-repository'
import { appPaths, bindHostAppPaths } from '../../host-shell/app-paths'
import { HostShellUnboundError } from '../../host-shell/host-shell-slot'
import {
  UsageCostKnownSessionsService,
  UsageCostManagedWorktreesService,
} from '../../ports/usage-cost'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { SettingsService } from '../../services/settings-service'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'

export type ConfigChannel = (typeof HOST_UI_REVISION_35_CONFIG_CHANNELS)[number]

const settingsLayer = Layer.succeed(
  SettingsService,
  SettingsService.of({
    get: () => Effect.succeed(DEFAULT_SETTINGS),
    update: () => Effect.void,
    initialize: () => Effect.void,
    flushForTests: () => Effect.void,
  }),
)

/** No managed worktree has a Workspace record. */
const managedWorktreesLayer = Layer.succeed(
  UsageCostManagedWorktreesService,
  UsageCostManagedWorktreesService.of({ list: () => Effect.succeed([]) }),
)

/** OpenWaggle knows no Session. */
const knownSessionsLayer = Layer.succeed(
  UsageCostKnownSessionsService,
  UsageCostKnownSessionsService.of({ list: () => Effect.succeed([]) }),
)

/** The Host authorizes only `authorizedRoot`, as its own Session roots would. */
function authorizationLayer(authorizedRoot: string) {
  return Layer.succeed(
    WorkspaceProjectAuthorization,
    WorkspaceProjectAuthorization.of({
      authorize: (projectPath) =>
        projectPath === authorizedRoot
          ? Effect.succeed(authorizedRoot)
          : Effect.fail(new Error('Project path is not authorized for workspace access.')),
    }),
  )
}

function hostLayer(authorizedRoot = '/nowhere') {
  return Layer.mergeAll(
    settingsLayer,
    SettingsWagglePresetsRepositoryLive,
    PiSessionTreePreferencesLive,
    LazyPiUsageCostScannerLive,
    managedWorktreesLayer,
    knownSessionsLayer,
    LazyProjectSyntaxCatalogReaderLive,
    authorizationLayer(authorizedRoot),
  )
}

/**
 * The component tier binds no Host shell, and listing saved approvals reads the ones this machine
 * keeps in the Host's state folder, so a run without one gets a temporary profile.
 */
async function ensureHostAppPaths() {
  try {
    appPaths.userData()
    return
  } catch (error) {
    if (!(error instanceof HostShellUnboundError)) throw error
  }
  const userData = await temporaryTestDirectory('host-user-data-')
  bindHostAppPaths({
    userData: () => userData,
    logs: () => path.join(userData, 'logs'),
    appRoot: () => process.cwd(),
  })
}

export async function dispatch(
  channel: ConfigChannel,
  args: readonly unknown[],
  options: { readonly authorizedRoot?: string; readonly callerId?: string } = {},
) {
  await ensureHostAppPaths()
  // The request as GUI main encodes it (`executeHostUi`) and writes it into a JSON frame.
  const frameText = JSON.stringify({
    contractVersion: 1,
    requestId: `config-${channel}`,
    channel,
    args: args.map((argument) =>
      argument === undefined
        ? { kind: 'undefined' as const }
        : { kind: 'value' as const, value: toHostUiJsonValue(argument) },
    ),
  })
  // What the Host reads back from that frame.
  const request = decodeUnknownOrThrow(hostUiV1RequestSchema, JSON.parse(frameText))
  const effect = dispatchHostUiRequest({
    caller: { callerId: options.callerId ?? 'gui:local-user' },
    negotiatedRevision: 35,
    request,
  }).pipe(Effect.provide(hostLayer(options.authorizedRoot)))
  // The dispatcher needs every Host service; these operations reach only the ones provided.
  const response = await Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof effect>, unknown>, typeof effect>(effect),
  )
  if (response.contract !== 'host-ui-v1') throw new Error('Expected a Host UI response.')
  const result = response.response.result
  return result.kind === 'undefined' ? undefined : result.value
}

export async function realProject(prefix: string) {
  return fs.realpath(await temporaryTestDirectory(prefix))
}

export function piAgentDirectory() {
  return path.join(os.homedir(), '.pi', 'agent')
}

export function openwaggleHomeDirectory() {
  return path.join(os.homedir(), '.openwaggle')
}
