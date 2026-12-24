import * as Effect from 'effect/Effect'
import { LOCAL_UPDATE_CONTRACT_VERSION } from '@shared/types/local-update'
import type { UpdateChannel } from '@shared/types/update-channel'
import { CLI_EXIT, CliError, cliExitCodeForKind } from '../../cli-error'
import { writeCliStdout } from '../../cli-stdout'
import { CommandCliUsageError, validateCommandCliOptions } from '../../command-cli-option-contract'
import { readLiveEnv } from '../../env'
import {
  assertCliAgentMayUseOwnerAuthority,
  createLocalSessionCliClientInput,
} from '../../local-session-cli-client'
import {
  hasFlag,
  option,
  type ParsedArguments,
  parseMcpCliArguments,
} from '../../mcp-cli-arguments'
import { PlatformServicesLive } from '../../platform/platform-services'
import { executeLocalSessionCommand } from '../../session-host/local-session-client'
import { sessionsCliResponseText, writeSessionsCliError } from '../../sessions-cli-output'
import { UPDATE_CHECK_JSON_TIMEOUT_MS } from '../../update-cli-check-output'
import { applyCommandNetworkProxy } from '../network-proxy/command-network-proxy'
import { withinProxyDeadline } from '../network-proxy/command-network-proxy-deadline'
import { stopHostForUpdateState } from './host-stop'
import { linuxInstallPaths } from './linux-install-paths'
import { makeServerSystem } from './server-system'
import { probeHostOnce } from './setup-cli'
import { type ReleaseFetch, standaloneReleaseSource } from './standalone-release-fetch'
import { holdProcessInterruptions } from './standalone-update-guard'
import {
  type TryFlock,
  tryFlock,
  UPDATE_IN_PROGRESS_MESSAGE,
  UPDATE_LOCK_FILE_NAME,
  updateLockBusy,
  withUpdateLock,
} from './standalone-update-lock'
import { recoverInterruptedUpdate } from './standalone-update-pending'
import { type InstallHostControl, installRelease } from './standalone-update-install'
import {
  type ReadUpdateChannel,
  readInstalledHost,
  reportResult,
  reportText,
  resolveChannelTarget,
  resolveExactTarget,
  type StandaloneUpdateResult,
} from './standalone-update-target'
import { servicePointsToDesktopApp, type ServerSystem } from './systemd-service'

/*
 * `openwaggle update` in the standalone Linux Session Host (ADR 0095): checks the update channel's
 * newest release, verifies it through the release checks, installs it beside the current version
 * and switches the Host to it, moving back when the new version does not answer. It runs only
 * when someone runs it: nothing starts it on a timer or at startup.
 */

const UPDATE_AGENT_REFUSAL =
  'OpenWaggle agents cannot check for or install OpenWaggle updates. Ask the user to run openwaggle update.'
const UPDATE_DESKTOP_COMMAND = 'curl -fsSL https://openwaggle.ai/install | bash'
const UPDATE_OPTIONS = ['channel', 'version', 'check', 'yes', 'y', 'json', 'help', 'h'] as const
const UPDATE_BOOLEAN_OPTIONS = new Set(['check', 'yes', 'y', 'json', 'help', 'h'])
const NO_POSITIONALS = 0

export interface StandaloneUpdateDependencies extends InstallHostControl {
  readonly system: Effect.Effect<ServerSystem>
  readonly fetch: ReleaseFetch
  /** `OPENWAGGLE_RELEASES_API_URL` and `OPENWAGGLE_RELEASE_API_URL`, as `install.sh` reads them. */
  readonly env: { readonly releasesApiUrl?: string; readonly releaseApiUrl?: string }
  /** This process's architecture, used when the installed `standalone.json` names none. */
  readonly arch: string
  /** Refuses an OpenWaggle agent Run, which may neither check nor install (#351). */
  readonly assertMayUpdate: () => void
  readonly readChannel: ReadUpdateChannel
  readonly writeStdout: (text: string) => Promise<void>
  /** Tries the update lock on an open file: `flock -n`, or a test's stand-in. */
  readonly tryFlock: TryFlock
}

async function readSavedChannel(requested: UpdateChannel | undefined) {
  const client = await createLocalSessionCliClientInput(parseMcpCliArguments([]), {
    agentRefusal: UPDATE_AGENT_REFUSAL,
  })
  const result = await executeLocalSessionCommand({
    ...client,
    payload: {
      contract: 'local-update-v1',
      request: requested
        ? {
            contractVersion: LOCAL_UPDATE_CONTRACT_VERSION,
            operation: 'set-channel',
            channel: requested,
          }
        : { contractVersion: LOCAL_UPDATE_CONTRACT_VERSION, operation: 'get-channel' },
    },
  })
  if (result.contract !== 'local-update-v1') {
    throw new Error('Session Host returned a mismatched update channel response.')
  }
  return result.response.updateChannel
}

function writeStderr(text: string) {
  process.stderr.write(text)
}

export function defaultStandaloneUpdateDependencies() {
  const env = readLiveEnv()
  const dependencies: StandaloneUpdateDependencies = {
    system: makeServerSystem().pipe(Effect.provide(PlatformServicesLive)),
    fetch: (url, init) => fetch(url, init),
    env: {
      ...(env.OPENWAGGLE_RELEASES_API_URL
        ? { releasesApiUrl: env.OPENWAGGLE_RELEASES_API_URL }
        : {}),
      ...(env.OPENWAGGLE_RELEASE_API_URL ? { releaseApiUrl: env.OPENWAGGLE_RELEASE_API_URL } : {}),
    },
    arch: process.arch,
    assertMayUpdate: () => assertCliAgentMayUseOwnerAuthority(UPDATE_AGENT_REFUSAL),
    readChannel: readSavedChannel,
    probeHostInstance: async () => (await probeHostOnce()).hostInstanceId ?? null,
    stopHost: stopHostForUpdateState,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    writeStdout: writeCliStdout,
    writeStderr,
    holdInterruptions: () => holdProcessInterruptions(writeStderr),
    tryFlock,
  }
  return dependencies
}

export function standaloneUpdateUsage() {
  return `OpenWaggle update

Usage:
  openwaggle update [--channel stable|beta|alpha] [--check] [--yes] [--json]
  openwaggle update --version <version> [--check] [--yes] [--json]

Downloads the newest standalone Session Host release on the update channel,
verifies its SHA-256 checksum against the release's SHA256SUMS.txt, installs it
beside the current version in ~/.local/lib/openwaggle/host, stops the Session
Host the way openwaggle host stop --update does, and starts the new version.
If the new version does not answer, it moves back to the previous one.

The selected channel is shared with the desktop app. --check only reports: it
never changes the saved channel, even with --channel. An exact version is a
one-time install, does not change the saved channel, and cannot be older than
the installed version: downgrades are unsupported.

Options:
  --channel <channel>  Update from stable, beta, or alpha, and save that channel
  --version <version>  Install this exact release
  --check              Report the available version without installing it
  -y, --yes            Stop the Session Host only when no agent runs are active,
                       instead of asking
  --json               Print one JSON result (implies --yes)
  -h, --help           Show this help`
}

/**
 * One Session Host per account (ADR 0095): when the desktop app is installed, or the boot service
 * runs its Host, the desktop app's updater keeps that Host current, so this command changes
 * nothing.
 */
async function refuseDesktopHost(system: ServerSystem) {
  const paths = linuxInstallPaths(system)
  const [appInstalled, unit] = await Promise.all([
    Effect.runPromise(system.isExecutable(paths.appImagePath)),
    Effect.runPromise(system.readFile(paths.systemdUnitPath)),
  ])
  if (!appInstalled && !servicePointsToDesktopApp(unit)) return
  throw new CliError(
    'conflict',
    `The OpenWaggle desktop app${appInstalled ? ` (${paths.appImagePath})` : ''} runs this account's Session Host, so openwaggle update changed nothing. Update the desktop app instead: in the app, Settings > General > About & Updates, or run ${UPDATE_DESKTOP_COMMAND}.`,
  )
}

async function runUpdate(parsed: ParsedArguments, dependencies: StandaloneUpdateDependencies) {
  dependencies.assertMayUpdate()
  const system = await Effect.runPromise(dependencies.system)
  await refuseDesktopHost(system)
  // --check changes nothing, so it only tries the lock (in updateSteps); anything else holds it
  // until it returns.
  if (hasFlag(parsed, 'check')) return updateSteps(parsed, dependencies, system)
  const { hostRoot } = linuxInstallPaths(system)
  const body = () => updateSteps(parsed, dependencies, system)
  // Without a Host root there is nothing to lock or change: the steps say nothing is installed.
  if (!(await Effect.runPromise(system.exists(hostRoot)))) return body()
  return withUpdateLock({
    hostRoot,
    lockFile: system.join(hostRoot, UPDATE_LOCK_FILE_NAME),
    flock: dependencies.tryFlock,
    body,
  })
}

async function refuseWhileUpdating(system: ServerSystem, flock: TryFlock) {
  const lockFile = system.join(linuxInstallPaths(system).hostRoot, UPDATE_LOCK_FILE_NAME)
  if (!(await updateLockBusy(lockFile, flock))) return
  throw new CliError('conflict', UPDATE_IN_PROGRESS_MESSAGE)
}

async function updateSteps(
  parsed: ParsedArguments,
  dependencies: StandaloneUpdateDependencies,
  system: ServerSystem,
) {
  const json = hasFlag(parsed, 'json')
  const progress = (line: string) =>
    json ? Promise.resolve() : dependencies.writeStdout(`${line}\n`)
  const ifIdle = json || hasFlag(parsed, 'yes') || hasFlag(parsed, 'y')
  const checkOnly = hasFlag(parsed, 'check')
  // --check holds the lock only for the instant it tries it. While another run holds it, that run
  // is changing the Host root, and a marker it wrote is not an interrupted update.
  if (checkOnly) await refuseWhileUpdating(system, dependencies.tryFlock)
  await recoverInterruptedUpdate({
    system,
    checkOnly,
    ifIdle,
    progress,
    host: dependencies,
  })
  const installed = await readInstalledHost(system, dependencies.arch)
  const source = standaloneReleaseSource({ fetch: dependencies.fetch, ...dependencies.env })
  // As in the desktop app, --json reads the saved channel first so every result reports it.
  const savedChannel = json ? await dependencies.readChannel(undefined) : undefined
  const version = option(parsed, 'version')
  const target = version
    ? await resolveExactTarget(source, installed, version)
    : await resolveChannelTarget({
        parsed,
        source,
        installed,
        savedChannel,
        readChannel: dependencies.readChannel,
      })
  if (target.status !== 'available' || hasFlag(parsed, 'check')) {
    await dependencies.writeStdout(
      json
        ? sessionsCliResponseText('update', reportResult(target, savedChannel), true)
        : `${reportText(target, installed)}\n`,
    )
    return CLI_EXIT.SUCCESS
  }
  const { release } = target
  const from = target.channel ? ` from the ${target.channel} channel` : ''
  await progress(`Updating OpenWaggle ${installed.version} to ${release.version}${from}…`)
  const host = await installRelease({
    system,
    installed,
    release,
    source,
    ifIdle,
    progress,
    host: dependencies,
  })
  const result = {
    ...reportResult(target, savedChannel),
    status: 'updated',
    previousVersion: installed.version,
    host,
  } satisfies StandaloneUpdateResult
  await dependencies.writeStdout(
    json
      ? sessionsCliResponseText('update', result, true)
      : `Updated OpenWaggle ${installed.version} to ${release.version}. ${installed.version} stays installed, so a later failed update can move back to it.\n`,
  )
  return CLI_EXIT.SUCCESS
}

export async function runStandaloneUpdateCli(
  args: readonly string[],
  dependencies: StandaloneUpdateDependencies = defaultStandaloneUpdateDependencies(),
) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  try {
    validateCommandCliOptions({
      surface: 'OpenWaggle',
      route: 'update',
      arguments: parsed,
      optionsByRoute: { update: UPDATE_OPTIONS },
      booleanOptions: UPDATE_BOOLEAN_OPTIONS,
      argumentsByRoute: { update: { minimum: NO_POSITIONALS, maximum: NO_POSITIONALS } },
    })
    if (hasFlag(parsed, 'help') || hasFlag(parsed, 'h')) {
      await dependencies.writeStdout(`${standaloneUpdateUsage()}\n`)
      return CLI_EXIT.SUCCESS
    }
    if (parsed.options.has('channel') && parsed.options.has('version')) {
      throw new CommandCliUsageError('--channel and --version cannot be used together.')
    }
    // The release feed and the download go through it (ADR 0107), within the release check's limit.
    await applyCommandNetworkProxy({
      writeStderr: dependencies.writeStderr,
      bound: (applied) => withinProxyDeadline(applied, UPDATE_CHECK_JSON_TIMEOUT_MS),
    })
    return await runUpdate(parsed, dependencies)
  } catch (error) {
    return cliExitCodeForKind(writeSessionsCliError(error, json, dependencies.writeStderr))
  }
}
