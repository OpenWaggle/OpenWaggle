import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import type { IpcInvokeArgs } from '@shared/types/ipc'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import {
  executeLocalSessionCommand,
  type LocalSessionClientConnectionInput,
} from '../session-host/local-session-client'
import {
  ensureLocalSessionHost,
  isLocalSessionHostUnavailable,
} from '../session-host/local-session-host-launcher'
import { namedLocalSessionHostFailure } from '../session-host/local-session-client-protocol-error'
import { refreshLocalSessionHostEndpoint } from '../session-host/local-session-paths'
import { SessionHostUnreachableError } from '../session-host/session-host-unreachable-error'
import { userFacingErrorDetail } from '../utils/describe-error'
import { executeConfiguredHostUi } from './configured-host-ui-client'
import {
  GUI_HOST_TAKEOVER_TIMEOUT_MS,
  guiHostNotReachedFailure,
  withMessageDeliveryFailure,
} from './gui-session-host-wait'
import { isReadOnlyHostUiInvocation } from './host-ui-read-only-invocation'
import { requiredCapability as scheduledTaskCapability } from './scheduled-task-commands'

type GuiSessionClientInput = Omit<
  LocalSessionClientConnectionInput,
  'workingDirectory' | 'clientKind'
>

type GuiSessionCommandRoute =
  | { readonly mode: 'local' }
  | { readonly mode: 'remote'; readonly client: GuiSessionClientInput }
  | { readonly mode: 'retired-for-upgrade' }

/** Set by the build (`main-lazy-module-define.ts`): true in the Host's and the commands' bundles. */
declare const __OW_WITHOUT_WINDOW__: boolean | undefined

/** True where no window runs, so nothing is relayed and the build drops the relay and its client. */
const WITHOUT_WINDOW = typeof __OW_WITHOUT_WINDOW__ !== 'undefined' && __OW_WITHOUT_WINDOW__

let guiSessionCommandRoute: GuiSessionCommandRoute = { mode: 'local' }
let guiSessionCommandRouteEpoch = 0

export class GuiSessionHostRetiredForUpgradeError extends Error {
  constructor() {
    super('This OpenWaggle window retired its Session Host for an upgrade. Restart it to continue.')
    this.name = 'GuiSessionHostRetiredForUpgradeError'
  }
}

/**
 * The window's Session Host client was replaced while a call waited, such as by a reattach after
 * the Host restarted. The call is abandoned rather than sent to a client it did not start on; the
 * next call uses the new one.
 */
export class GuiSessionHostClientChangedError extends SessionHostUnreachableError {
  override readonly name = 'GuiSessionHostClientChangedError'
  constructor() {
    super('The Session Host client of this window changed during the call.')
  }
}

export interface GuiSessionCommandDependencies {
  readonly execute: typeof executeLocalSessionCommand
  readonly ensure: (input: Parameters<typeof ensureLocalSessionHost>[0]) => Promise<unknown>
  readonly refreshPaths: typeof refreshLocalSessionHostEndpoint
}

function canRetryAfterAmbiguousTransportFailure(payload: LocalSessionCommandPayload) {
  return (
    payload.contract === 'session-query-v2' ||
    payload.contract === 'session-control-v2' ||
    payload.contract === 'session-lifecycle-v2' ||
    payload.contract === 'local-access-v1'
  )
}

export function configureGuiSessionCommandClient(input: GuiSessionClientInput | null) {
  guiSessionCommandRoute = input ? { mode: 'remote', client: input } : { mode: 'local' }
  guiSessionCommandRouteEpoch += 1
}

export function retireGuiSessionCommandClientForUpgrade() {
  guiSessionCommandRoute = { mode: 'retired-for-upgrade' }
  guiSessionCommandRouteEpoch += 1
}

function requireActiveGuiSessionCommandRoute(expectedEpoch: number) {
  const route = guiSessionCommandRoute
  if (route.mode === 'retired-for-upgrade') {
    throw new GuiSessionHostRetiredForUpgradeError()
  }
  if (route.mode !== 'remote' || guiSessionCommandRouteEpoch !== expectedEpoch) {
    throw new GuiSessionHostClientChangedError()
  }
  return route
}

async function refreshConfiguredHostUiRoute(expectedEpoch: number, replaySafe: boolean) {
  const client = requireActiveGuiSessionCommandRoute(expectedEpoch).client
  let paths: GuiSessionClientInput['paths']
  try {
    paths = await refreshLocalSessionHostEndpoint(client.paths)
  } catch (error) {
    if (!replaySafe || !isLocalSessionHostUnavailable(error)) throw error
    requireActiveGuiSessionCommandRoute(expectedEpoch)
    await ensureLocalSessionHost({
      ...client,
      clientKind: 'gui',
      takeoverTimeoutMs: GUI_HOST_TAKEOVER_TIMEOUT_MS,
    })
    const recovered = requireActiveGuiSessionCommandRoute(expectedEpoch)
    paths = await refreshLocalSessionHostEndpoint(recovered.client.paths)
  }
  const active = requireActiveGuiSessionCommandRoute(expectedEpoch)
  guiSessionCommandRoute = { mode: 'remote', client: { ...active.client, paths } }
  return guiSessionCommandRoute.client
}

export type ConfiguredHostUiInvocation =
  | { readonly handled: false }
  | { readonly handled: true; readonly result: unknown }

export async function invokeConfiguredHostUi<C extends HostBackedGuiChannel>(
  channel: C,
  args: IpcInvokeArgs<C>,
) {
  return invokeConfiguredHostUiRaw(channel, args)
}

/**
 * Relays one Host-backed call. A raw socket failure ends it as the named
 * `LocalSessionHostSocketError`, so the window reads a plain sentence, not Node's socket path.
 */
export async function invokeConfiguredHostUiRaw(
  channel: HostBackedGuiChannel,
  args: readonly unknown[],
) {
  if (WITHOUT_WINDOW) return { handled: false } satisfies ConfiguredHostUiInvocation
  const replaySafe = isReadOnlyHostUiInvocation(channel, args)
  try {
    return await relayConfiguredHostUi(channel, args, replaySafe)
  } catch (error) {
    throw namedLocalSessionHostFailure(error, !replaySafe)
  }
}

async function relayConfiguredHostUi(
  channel: HostBackedGuiChannel,
  args: readonly unknown[],
  replaySafe: boolean,
) {
  const route = guiSessionCommandRoute
  if (route.mode === 'local') {
    const invocation: ConfiguredHostUiInvocation = { handled: false }
    return invocation
  }
  if (route.mode === 'retired-for-upgrade') throw new GuiSessionHostRetiredForUpgradeError()
  const expectedEpoch = guiSessionCommandRouteEpoch
  const client = await refreshConfiguredHostUiRoute(expectedEpoch, replaySafe)
  try {
    const result = await executeConfiguredHostUi({ client, channel, args })
    const invocation: ConfiguredHostUiInvocation = { handled: true, result }
    return invocation
  } catch (error) {
    if (!replaySafe || !isLocalSessionHostUnavailable(error)) throw error
    const active = requireActiveGuiSessionCommandRoute(expectedEpoch)
    await ensureLocalSessionHost({
      ...active.client,
      clientKind: 'gui',
      takeoverTimeoutMs: GUI_HOST_TAKEOVER_TIMEOUT_MS,
    })
    const recoveredClient = await refreshConfiguredHostUiRoute(expectedEpoch, replaySafe)
    const result = await executeConfiguredHostUi({ client: recoveredClient, channel, args })
    const invocation: ConfiguredHostUiInvocation = { handled: true, result }
    return invocation
  }
}

export function dispatchConfiguredGuiSessionCommand(
  input: {
    readonly caller: LocalSessionCallerIdentity
    readonly payload: LocalSessionCommandPayload
  },
  dependencyOverrides: Partial<GuiSessionCommandDependencies> = {},
) {
  if (WITHOUT_WINDOW) return undefined
  const dependencies: GuiSessionCommandDependencies = {
    execute: executeLocalSessionCommand,
    ensure: ensureLocalSessionHost,
    refreshPaths: refreshLocalSessionHostEndpoint,
    ...dependencyOverrides,
  }
  const route = guiSessionCommandRoute
  if (input.caller.callerId !== 'gui:local-user' || route.mode === 'local') return undefined
  if (route.mode === 'retired-for-upgrade') {
    return Effect.fail(new GuiSessionHostRetiredForUpgradeError())
  }
  const expectedEpoch = guiSessionCommandRouteEpoch
  return Effect.tryPromise({
    try: () =>
      withMessageDeliveryFailure(input.payload, dependencies.execute, (execute) =>
        executeConfiguredGuiSessionCommand(input, { ...dependencies, execute }, expectedEpoch),
      ),
    catch: (error) => userFacingCommandFailure(error, input.payload),
  })
}

/**
 * Whether a command could have changed something when its answer is lost: a Session query and a
 * Scheduled tasks read (the Host's `schedules:read` operations) cannot; anything else may.
 */
function commandMayChange(payload: LocalSessionCommandPayload) {
  if (payload.contract === 'session-query-v2') return false
  if (payload.contract !== 'scheduled-tasks-v1') return true
  return scheduledTaskCapability(payload.request.command) !== 'schedules:read'
}

/**
 * Surfaces the Host's reason (for example "Nothing to compact (session too small)") instead of
 * Effect's generic UnknownError message. The text reaches the renderer, so it is redacted and
 * bounded; the original error stays available as the cause for logs and classification. A Host
 * the window cannot reach yet keeps its error's name, which the renderer tells it by
 * (`sessionHostFailureHealsByWaiting`), and a raw socket failure becomes that named error first.
 */
function userFacingCommandFailure(error: unknown, payload: LocalSessionCommandPayload) {
  const named = namedLocalSessionHostFailure(error, commandMayChange(payload))
  const detail = userFacingErrorDetail(named instanceof Error ? named.message : String(named))
  const failure = new Error(detail, { cause: named })
  if (named instanceof SessionHostUnreachableError) failure.name = named.name
  return failure
}

/** Waits, briefly, for a Host to answer before a command goes on; see `guiHostNotReachedFailure`. */
async function ensureForCommand(
  dependencies: GuiSessionCommandDependencies,
  client: Parameters<typeof ensureLocalSessionHost>[0],
  input: { readonly payload: LocalSessionCommandPayload },
  priorFailure?: unknown,
) {
  try {
    await dependencies.ensure({ ...client, takeoverTimeoutMs: GUI_HOST_TAKEOVER_TIMEOUT_MS })
  } catch (waitFailure) {
    throw guiHostNotReachedFailure({
      waitFailure,
      payload: input.payload,
      mayChange: commandMayChange(input.payload),
      ...(priorFailure === undefined ? {} : { priorFailure }),
    })
  }
}

async function executeConfiguredGuiSessionCommand(
  input: {
    readonly caller: LocalSessionCallerIdentity
    readonly payload: LocalSessionCommandPayload
  },
  dependencies: GuiSessionCommandDependencies,
  expectedEpoch: number,
) {
  const configuredGuiClient = requireActiveGuiSessionCommandRoute(expectedEpoch).client
  let paths: GuiSessionClientInput['paths']
  try {
    paths = await dependencies.refreshPaths(configuredGuiClient.paths)
  } catch (error) {
    if (!isLocalSessionHostUnavailable(error)) throw error
    requireActiveGuiSessionCommandRoute(expectedEpoch)
    await ensureForCommand(dependencies, { ...configuredGuiClient, clientKind: 'gui' }, input)
    requireActiveGuiSessionCommandRoute(expectedEpoch)
    paths = await dependencies.refreshPaths(configuredGuiClient.paths)
  }
  const activeRoute = requireActiveGuiSessionCommandRoute(expectedEpoch)
  guiSessionCommandRoute = { mode: 'remote', client: { ...activeRoute.client, paths } }
  const commandInput = {
    ...configuredGuiClient,
    paths,
    clientKind: 'gui' as const,
    ...(input.caller.workingDirectory ? { workingDirectory: input.caller.workingDirectory } : {}),
    payload: input.payload,
  }
  try {
    return await dependencies.execute(commandInput)
  } catch (error) {
    if (
      !isLocalSessionHostUnavailable(error) ||
      !canRetryAfterAmbiguousTransportFailure(input.payload)
    ) {
      throw error
    }
    requireActiveGuiSessionCommandRoute(expectedEpoch)
    await ensureForCommand(
      dependencies,
      { ...configuredGuiClient, paths, clientKind: 'gui' },
      input,
      error,
    )
    const currentRoute = requireActiveGuiSessionCommandRoute(expectedEpoch)
    const recoveredPaths = await dependencies.refreshPaths(currentRoute.client.paths)
    const recoveredRoute = requireActiveGuiSessionCommandRoute(expectedEpoch)
    guiSessionCommandRoute = {
      mode: 'remote',
      client: { ...recoveredRoute.client, paths: recoveredPaths },
    }
    return dependencies.execute({ ...commandInput, paths: recoveredPaths })
  }
}
