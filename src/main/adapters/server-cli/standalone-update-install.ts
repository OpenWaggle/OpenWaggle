import * as Effect from 'effect/Effect'
import { CliError } from '../../cli-error'
import { linuxInstallPaths } from './linux-install-paths'
import {
  HOST_LAYOUT_FILES,
  pointCurrentAt,
  pruneHostVersions,
  stageHostVersion,
  sweepInterruptedLeftovers,
  versionFolderOf,
} from './standalone-host-versions'
import { verifyStandaloneRelease } from './standalone-release-checks'
import {
  downloadReleaseAsset,
  releaseAsset,
  type StandaloneRelease,
  tarballAssetName,
} from './standalone-release-source'
import type { StandaloneReleaseSource } from './standalone-release-fetch'
import {
  describeUnhealthy,
  type HostStartMode,
  serviceRunsHost,
  startAndCheck,
  stopHostBeforeSwap,
  stopStartedHost,
} from './standalone-update-host'
import {
  clearPendingUpdate,
  finishPendingUpdate,
  type PendingUpdate,
  writePendingUpdate,
} from './standalone-update-pending'
import {
  DOWNLOAD_FOLDER_PREFIX,
  makePrivateTemporaryDirectory,
  removeDirectory,
  runPlatform,
  sweepStaleDownloadFolders,
} from './standalone-update-platform'
import type { InterruptionHold } from './standalone-update-guard'
import type { InstalledHost } from './standalone-update-target'
import { type ServerSystem, SYSTEMD_SERVICE_NAME } from './systemd-service'

/*
 * Installs a standalone Host release beside the current one and switches to it (ADR 0095):
 * download and verify first, so a failed download or check stops nothing; then stop the Host as
 * an update does (ADR 0047), move `current`, start the new version and check that it answers,
 * moving back when it does not.
 */

export interface InstallHostControl {
  /** The running Host's instance, so the health check can tell a new Host from the old one. */
  readonly probeHostInstance: () => Promise<string | null>
  /** Stops the Session Host as an update does and returns its state (`host stop --update`). */
  readonly stopHost: (options: { readonly ifIdle: boolean }) => Promise<string>
  readonly wait: (ms: number) => Promise<void>
  readonly now: () => number
  readonly writeStderr: (text: string) => void
  /** Holds SIGHUP, SIGINT and SIGTERM while `current` names a version that has not answered. */
  readonly holdInterruptions: () => InterruptionHold
}

export interface InstallInput {
  readonly system: ServerSystem
  readonly installed: InstalledHost
  readonly release: StandaloneRelease
  readonly source: StandaloneReleaseSource
  /** Stop the Host only when no agent runs are active (`--yes`, `--json`), instead of asking. */
  readonly ifIdle: boolean
  readonly progress: (line: string) => Promise<void>
  readonly host: InstallHostControl
}

/** Downloads and verifies the release in a private 0700 folder, then stages its version folder. */
async function downloadAndStage(input: InstallInput) {
  const { system, installed, release, source, progress } = input
  const assetName = tarballAssetName(release, installed.arch)
  const asset = releaseAsset(release, assetName)
  if (!asset) {
    throw new CliError('not_found', `Release ${release.tag} does not include ${assetName}.`)
  }
  const workDirectory = await makePrivateTemporaryDirectory(DOWNLOAD_FOLDER_PREFIX)
  try {
    await progress(`Downloading ${asset.name}…`)
    const artifact = await runPlatform(downloadReleaseAsset(source, asset, workDirectory))
    const checks = await verifyStandaloneRelease({ release, artifact, source })
    await progress(`Verified ${asset.name}: ${checks.join(', ')}.`)
    return await runPlatform(
      stageHostVersion({
        system,
        hostRoot: linuxInstallPaths(system).hostRoot,
        tarballPath: artifact.path,
        version: release.version,
        arch: installed.arch,
      }),
    )
  } finally {
    await removeDirectory(workDirectory)
  }
}

/** Moves `current` back to the version the update came from and starts its Host again. */
async function rollBack(
  input: InstallInput & {
    readonly mode: HostStartMode
    readonly versionDirectory: string
    readonly reason: string
  },
) {
  const { system, installed, release, mode, host } = input
  const { hostRoot } = linuxInstallPaths(system)
  host.writeStderr(
    `OpenWaggle ${release.version} did not start (${input.reason}). Moving back to ${installed.version}…\n`,
  )
  if (mode === 'on-demand') {
    const failedLauncher = system.join(input.versionDirectory, HOST_LAYOUT_FILES.launcher)
    const stopFailure = await Effect.runPromise(stopStartedHost(system, failedLauncher))
    if (stopFailure) {
      host.writeStderr(
        `Could not stop the Session Host of OpenWaggle ${release.version} (${stopFailure}). It may still be running.\n`,
      )
    }
  }
  await runPlatform(pointCurrentAt(hostRoot, installed.name))
  const restored = await startAndCheck({
    system,
    mode,
    launcher: system.join(hostRoot, installed.name, HOST_LAYOUT_FILES.launcher),
    version: installed.version,
    stoppedHostInstanceId: null,
    clock: host,
  })
  await removeDirectory(input.versionDirectory)
  await runPlatform(clearPendingUpdate(hostRoot))
  const after = restored.healthy
    ? ', whose Session Host is running again'
    : `, but its Session Host did not answer either (${describeUnhealthy(restored.observation, installed.version)}). Check openwaggle status`
  return new CliError(
    'internal',
    `OpenWaggle ${release.version} did not start (${input.reason}), so OpenWaggle moved back to ${installed.version}${after}.`,
  )
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Writes the marker and moves `current` to the new version. If either fails (a full disk, say),
 * the Host has already stopped, so this puts `current` back if it moved, starts the installed
 * version's Host again, and fails the update.
 */
async function switchCurrent(
  input: InstallInput & {
    readonly mode: HostStartMode
    readonly versionDirectory: string
    readonly pending: PendingUpdate
  },
) {
  const { system, installed, release, host } = input
  const { hostRoot } = linuxInstallPaths(system)
  try {
    // What no signal handler catches (SIGKILL, a crash, a power loss) the next update finds here.
    await runPlatform(writePendingUpdate(hostRoot, input.pending))
    await runPlatform(pointCurrentAt(hostRoot, release.version))
  } catch (error) {
    host.writeStderr(
      `Could not switch to OpenWaggle ${release.version} (${messageOf(error)}). Starting the Session Host of ${installed.version} again…\n`,
    )
    await runPlatform(pointCurrentAt(hostRoot, installed.name)).catch(() => undefined)
    await runPlatform(clearPendingUpdate(hostRoot)).catch(() => undefined)
    await removeDirectory(input.versionDirectory)
    const restored = await startAndCheck({
      system,
      mode: input.mode,
      launcher: system.join(hostRoot, installed.name, HOST_LAYOUT_FILES.launcher),
      version: installed.version,
      stoppedHostInstanceId: null,
      clock: host,
    })
    const after = restored.healthy
      ? ', whose Session Host is running again'
      : `, but its Session Host did not answer (${describeUnhealthy(restored.observation, installed.version)}). Check openwaggle status`
    throw new CliError(
      'internal',
      `Could not switch to OpenWaggle ${release.version} (${messageOf(error)}), so OpenWaggle stays on ${installed.version}${after}.`,
      { cause: error },
    )
  }
}

/**
 * Installs the release and switches the Host to it. Returns how the new Host runs; throws, with
 * `current` back where it was, when the Host would not stop or the new version did not answer.
 */
export async function installRelease(input: InstallInput) {
  const { system, installed, release, progress, host } = input
  const { hostRoot } = linuxInstallPaths(system)
  await runPlatform(sweepInterruptedLeftovers(hostRoot))
  await sweepStaleDownloadFolders(host.now()).catch(() => undefined)
  const versionDirectory = await downloadAndStage(input)
  const mode: HostStartMode = (await Effect.runPromise(serviceRunsHost(system)))
    ? 'service'
    : 'on-demand'
  const stoppedHostInstanceId = await host.probeHostInstance().catch(() => null)
  await progress('Stopping the Session Host…')
  try {
    await stopHostBeforeSwap({ stopHost: host.stopHost, ifIdle: input.ifIdle })
  } catch (error) {
    await removeDirectory(versionDirectory)
    throw error
  }
  const pending: PendingUpdate = {
    from: installed.name,
    fromVersion: installed.version,
    to: release.version,
  }
  // From here until the verdict or the rollback, `current` may name a version that has not
  // answered, so an interruption must not end the command.
  const hold = host.holdInterruptions()
  try {
    await switchCurrent({ ...input, mode, versionDirectory, pending })
    await progress(
      mode === 'service'
        ? `Restarting ${SYSTEMD_SERVICE_NAME} on OpenWaggle ${release.version}…`
        : `Starting the Session Host of OpenWaggle ${release.version}…`,
    ).catch(() => undefined)
    const health = await startAndCheck({
      system,
      mode,
      launcher: system.join(versionDirectory, HOST_LAYOUT_FILES.launcher),
      version: release.version,
      stoppedHostInstanceId,
      clock: host,
    })
    if (!health.healthy) {
      throw await rollBack({
        ...input,
        mode,
        versionDirectory,
        reason: describeUnhealthy(health.observation, release.version),
      })
    }
    await finishPendingUpdate(hostRoot, pending, host.writeStderr)
  } finally {
    hold.release()
  }
  const running = await runPlatform(versionFolderOf(hostRoot, system.currentStandaloneLauncher))
  await runPlatform(
    pruneHostVersions(hostRoot, [release.version, installed.name, ...(running ? [running] : [])]),
  ).catch((error: unknown) => {
    host.writeStderr(`Could not remove older versions from ${hostRoot}: ${messageOf(error)}\n`)
  })
  return mode
}
