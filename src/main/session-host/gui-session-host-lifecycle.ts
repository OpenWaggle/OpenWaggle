import { LOCAL_SESSION_CURRENT_REVISION } from '@shared/types/local-session-protocol'
import { configureGuiSessionCommandClient } from '../application/gui-session-command-router'
import { createLogger } from '../logger'
import { configureGuiMachineConnection } from './gui-machine-client'
import {
  moveLegacySessionStoreIfNeeded,
  prepareGuiSessionHostStartup,
} from './gui-session-host-startup'
import { resetSessionHostReachability } from './gui-session-host-reachability'
import { setGuiAttachedToRemoteSessionHost } from './gui-session-host-state'
import { LocalSessionHostUpgradePendingError, probeLocalSessionHost } from './local-session-client'
import {
  ensureLocalSessionHost,
  isLocalSessionHostUnavailable,
  waitForLocalSessionHostRelease,
} from './local-session-host-launcher'
import { waitForPrelaunchedLocalSessionHost } from './local-session-host-prelaunch-wait'
import type { LocalSessionHostPaths } from './local-session-paths'
import { refreshLocalSessionHostEndpoint } from './local-session-paths'
import {
  hasSessionHostPrelaunch,
  type SessionHostPrelaunch,
  sessionHostPrelaunchClaim,
  takeSessionHostPrelaunch,
} from './session-host-prelaunch-handoff'
import { hostLaunchClaims } from './host-launch-claim'
import { startDesktopRelay } from './gui-desktop-relay'
import { startKeychainSecretMove } from './gui-keychain-secret-move'
import { startRemoteSessionHostRendererBridge } from './session-host-renderer-bridge'
import { releaseSessionHostForUpdate } from './session-host-update-release'

const logger = createLogger('gui-session-host')

function guiRemoteClient(paths: LocalSessionHostPaths, clientVersion: string) {
  return { paths, clientVersion, supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION] }
}

export interface GuiSessionHostStopOptions {
  /** Also stop the detached Host and wait for it to exit, because an update is installing. */
  readonly releaseHostForUpdate?: boolean
}

export interface GuiSessionHostLifecycle {
  readonly client: { readonly paths: LocalSessionHostPaths; readonly clientVersion: string }
  /** An aborted start stops waiting for a Host to listen; a Retry starts a new one. */
  readonly start: (signal?: AbortSignal) => Promise<void>
  readonly stop: (options?: GuiSessionHostStopOptions) => Promise<void>
}

async function attachToRemoteSessionHost(input: {
  readonly client: { readonly paths: LocalSessionHostPaths; readonly clientVersion: string }
  readonly isStopping: () => boolean
  readonly onUpgradePending?: () => void
  readonly onUpgradeReleased?: () => void
  /** An aborted start stops waiting for an updating Host to hand over. */
  readonly signal?: AbortSignal
}) {
  let currentPaths = input.client.paths
  try {
    currentPaths = await refreshLocalSessionHostEndpoint(currentPaths)
    const client = {
      ...input.client,
      paths: currentPaths,
    }
    await probeLocalSessionHost({ ...client, clientKind: 'gui' })
    if (input.isStopping()) return null
    configureGuiSessionCommandClient(client)
    // Opens on first use, so attaching adds no connection until machine work needs one.
    configureGuiMachineConnection(client)
    setGuiAttachedToRemoteSessionHost(true)
    void startKeychainSecretMove()
    void startDesktopRelay()
    return startRemoteSessionHostRendererBridge(client)
  } catch (error) {
    if (error instanceof LocalSessionHostUpgradePendingError) {
      input.onUpgradePending?.()
      const released = await waitForLocalSessionHostRelease(currentPaths.endpoint, {
        ...(input.signal ? { signal: input.signal } : {}),
      })
      if (released) {
        input.onUpgradeReleased?.()
        return null
      }
    }
    if (isLocalSessionHostUnavailable(error)) return null
    throw error
  }
}

/**
 * Attached to a Host that already listened: the claim the boot shim wrote for the Host it
 * launched, which will find the profile owned and exit, goes now instead of holding other clients'
 * launches for its 30 seconds.
 */
async function releasePrelaunchClaim(
  input: Pick<
    GuiSessionHostLifecycleInput,
    'userDataRoot' | 'prelaunchedHostClaim' | 'releaseLaunchClaim'
  >,
  paths: LocalSessionHostPaths,
) {
  const token = (input.prelaunchedHostClaim ?? sessionHostPrelaunchClaim)(input.userDataRoot)
  if (token) await (input.releaseLaunchClaim ?? hostLaunchClaims.release)(paths.stateRoot, token)
}

export interface GuiSessionHostLifecycleInput {
  readonly userDataRoot: string
  readonly clientVersion: string
  readonly startupMark: (label: string) => void
  /** The running Host is handing over to an update, and attaching waits until it has. */
  readonly onUpgradePending?: () => void
  /** The updating Host has handed over, and the start goes on. */
  readonly onUpgradeReleased?: () => void
  /** This start attached to a running Host or launched one: the Host's own startup is under way. */
  readonly onHostUnderway?: () => void
  /** Whether the boot shim launched this profile's Host (`boot/session-host-prelaunch`). */
  readonly hasPrelaunchedHost?: (userDataRoot: string) => boolean
  /** That Host, taken once: a Retry launches as usual. */
  readonly takePrelaunchedHost?: (userDataRoot: string) => SessionHostPrelaunch | null
  /** Waits for that Host to answer; false once it ended without answering. */
  readonly waitForPrelaunchedHost?: typeof waitForPrelaunchedLocalSessionHost
  /** The token of the launch claim the boot shim wrote for that Host, without taking it. */
  readonly prelaunchedHostClaim?: (userDataRoot: string) => string | null
  /** Removes the launch claim `token` names (`host-launch-claim.ts`). */
  readonly releaseLaunchClaim?: (stateRoot: string, token: string) => Promise<void>
}

export async function prepareGuiSessionHostLifecycle(input: GuiSessionHostLifecycleInput) {
  const takePrelaunchedHost = input.takePrelaunchedHost ?? takeSessionHostPrelaunch
  const hostPrelaunched = (input.hasPrelaunchedHost ?? hasSessionHostPrelaunch)(input.userDataRoot)
  const { paths } = await prepareGuiSessionHostStartup({ ...input, hostPrelaunched })
  const remoteClient = guiRemoteClient(paths, input.clientVersion)
  let stopRendererBridge: (() => void | Promise<void>) | null = null
  let stopping = false
  /** The boot shim's Host, once taken; while it lives, it creates or moves the store itself. */
  let claimedPrelaunch: SessionHostPrelaunch | null = null
  let storeLeftToPrelaunchedHost = hostPrelaunched

  /**
   * Before this process launches a Host itself: a prelaunched Host that ended (it failed to start,
   * or the profile was another Host's) left the store to move, which only this process may do.
   */
  const moveStoreUnlessPrelaunchedHostLives = async () => {
    if (!storeLeftToPrelaunchedHost) return
    if (claimedPrelaunch && !claimedPrelaunch.hasEnded()) return
    await moveLegacySessionStoreIfNeeded({ paths, startupMark: input.startupMark })
    storeLeftToPrelaunchedHost = false
  }

  const attachToExistingHost = async (signal?: AbortSignal) => {
    const stopBridge = await attachToRemoteSessionHost({
      client: remoteClient,
      isStopping: () => stopping,
      ...(input.onUpgradePending ? { onUpgradePending: input.onUpgradePending } : {}),
      ...(input.onUpgradeReleased ? { onUpgradeReleased: input.onUpgradeReleased } : {}),
      ...(signal ? { signal } : {}),
    })
    if (!stopBridge) return false
    stopRendererBridge = stopBridge
    input.onHostUnderway?.()
    return true
  }

  /** Attaches to the Host the boot shim launched, once it answers; false if it ended first. */
  const attachToPrelaunchedHost = async (signal?: AbortSignal) => {
    const prelaunch = takePrelaunchedHost(input.userDataRoot)
    if (!prelaunch) return false
    claimedPrelaunch = prelaunch
    input.startupMark('session-host-prelaunch-adopted')
    input.onHostUnderway?.()
    const waitForPrelaunchedHost =
      input.waitForPrelaunchedHost ?? waitForPrelaunchedLocalSessionHost
    const answered = await waitForPrelaunchedHost({
      ...remoteClient,
      clientKind: 'gui',
      prelaunch,
      ...(signal ? { signal } : {}),
    })
    signal?.throwIfAborted()
    return answered && (await attachToExistingHost(signal))
  }

  const lifecycle: GuiSessionHostLifecycle = {
    client: remoteClient,
    start: async (signal) => {
      stopping = false
      // Attached already: a second attachment would forward every Host event twice and leak.
      if (stopRendererBridge) return
      const attachedToRunningHost = await attachToExistingHost(signal)
      if (attachedToRunningHost) await releasePrelaunchClaim(input, paths)
      if (!attachedToRunningHost && !(await attachToPrelaunchedHost(signal))) {
        if (stopping) throw new Error('GUI Session Host startup was stopped.')
        signal?.throwIfAborted()
        await moveStoreUnlessPrelaunchedHostLives()
        signal?.throwIfAborted()
        await ensureLocalSessionHost({
          ...remoteClient,
          clientKind: 'gui',
          ...(signal ? { signal } : {}),
          ...(input.onUpgradePending ? { onUpgradePending: input.onUpgradePending } : {}),
          ...(input.onUpgradeReleased ? { onUpgradeReleased: input.onUpgradeReleased } : {}),
          // The launch itself, between these two marks, runs a PowerShell helper on Windows.
          onLaunching: () => input.startupMark('session-host-launch-started'),
          onLaunched: () => {
            input.startupMark('session-host-launched')
            input.onHostUnderway?.()
          },
        })
        signal?.throwIfAborted()
        if (!(await attachToExistingHost(signal))) {
          if (stopping) throw new Error('GUI Session Host startup was stopped.')
          throw new Error('The isolated GUI could not attach to an authoritative Session Host.')
        }
      }
      input.startupMark('session-host-listening')
    },
    stop: async (options = {}) => {
      stopping = true
      const stopBridge = stopRendererBridge
      stopRendererBridge = null
      try {
        await stopBridge?.()
      } finally {
        configureGuiSessionCommandClient(null)
        configureGuiMachineConnection(null)
        setGuiAttachedToRemoteSessionHost(false)
        resetSessionHostReachability()
        // Detached first, so nothing in this app can start a new Host while the old one stops.
        if (options.releaseHostForUpdate) {
          const outcome = await releaseSessionHostForUpdate({ ...remoteClient, clientKind: 'gui' })
          logger.info('Released the Session Host for an update', { outcome })
        }
      }
    },
  }
  return lifecycle
}
