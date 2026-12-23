import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { CliError } from '../../cli-error'
import { isReleaseVersion } from '../../release-versions'
import { linuxInstallPaths } from './linux-install-paths'
import {
  HOST_LAYOUT_FILES,
  pointCurrentAt,
  readCurrentHostVersion,
} from './standalone-host-versions'
import {
  describeUnhealthy,
  type HostStartMode,
  serviceRunsHost,
  startAndCheck,
  stopHostBeforeSwap,
} from './standalone-update-host'
import type { InstallHostControl } from './standalone-update-install'
import { removeDirectory, runPlatform, syncFile, syncFolder } from './standalone-update-platform'
import type { ServerSystem } from './systemd-service'

/*
 * The pending-update marker (ADR 0095). `openwaggle update` writes it in the Host root just before
 * it moves `current` to a version that has not answered yet, and removes it once the version has
 * answered or the update has moved back. The signal hold covers Ctrl-C and a dropped SSH session;
 * the marker covers what no handler catches: SIGKILL, a crash, or the machine losing power. The
 * next update finds it and moves back to the version the interrupted one came from, and `--check`
 * refuses until then.
 */

export const PENDING_UPDATE_FILE_NAME = '.pending-update.json'
const PRIVATE_FILE_MODE = 0o600

/**
 * The update in progress: the folder `current` named before, the version it moved to, and once
 * that version's Host has answered, `answered`, so a marker left by a failed removal or a kill
 * right after the verdict never rolls a healthy version back.
 */
export interface PendingUpdate {
  readonly from: string
  readonly fromVersion: string
  readonly to: string
  readonly answered?: true
}

function pendingPath(hostRoot: string) {
  return Effect.map(Path.Path, (path) => path.join(hostRoot, PENDING_UPDATE_FILE_NAME))
}

/** A version folder's own name: never a path, a dot folder, or empty. */
function isFolderName(name: unknown): name is string {
  return typeof name === 'string' && name !== '' && !name.startsWith('.') && !/[/\\]/u.test(name)
}

function decodePendingUpdate(text: string) {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const from: unknown = Reflect.get(value, 'from')
  const fromVersion: unknown = Reflect.get(value, 'fromVersion')
  const to: unknown = Reflect.get(value, 'to')
  if (!isFolderName(from) || typeof fromVersion !== 'string') return undefined
  if (typeof to !== 'string' || !isReleaseVersion(to)) return undefined
  const answered = Reflect.get(value, 'answered') === true
  const pending: PendingUpdate = { from, fromVersion, to, ...(answered ? { answered } : {}) }
  return pending
}

/** Writes the marker in one step: a private file beside it, renamed over it. */
export function writePendingUpdate(hostRoot: string, pending: PendingUpdate) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const target = yield* pendingPath(hostRoot)
    const temporary = `${target}.${globalThis.crypto.randomUUID()}`
    yield* fs.writeFileString(temporary, `${JSON.stringify(pending)}\n`, {
      mode: PRIVATE_FILE_MODE,
    })
    // On disk before `current` moves, so a power loss never leaves `current` moved without it.
    yield* syncFile(temporary)
    yield* fs.rename(temporary, target)
    yield* syncFolder(hostRoot)
  })
}

export function clearPendingUpdate(hostRoot: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(yield* pendingPath(hostRoot), { force: true })
  })
}

/** The marker an interrupted update left, `invalid` when it cannot be read, or null. */
export function readPendingUpdate(hostRoot: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const text = yield* fs
      .readFileString(yield* pendingPath(hostRoot))
      .pipe(Effect.orElseSucceed(() => undefined))
    if (text === undefined) return null
    return decodePendingUpdate(text) ?? ('invalid' as const)
  })
}

/**
 * Ends the marker of an update whose new Host answered: records that it answered, then removes
 * it. Neither failing fails the update; the warning says what the next update will do.
 */
export async function finishPendingUpdate(
  hostRoot: string,
  pending: PendingUpdate,
  writeStderr: (text: string) => void,
) {
  const recorded = await runPlatform(writePendingUpdate(hostRoot, { ...pending, answered: true }))
    .then(() => true)
    .catch(() => false)
  await runPlatform(clearPendingUpdate(hostRoot)).catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error)
    writeStderr(
      recorded
        ? `Could not remove ${PENDING_UPDATE_FILE_NAME} from ${hostRoot} (${detail}). It records that ${pending.to} answered, so the next update removes it.\n`
        : `Could not record that ${pending.to} answered in ${PENDING_UPDATE_FILE_NAME} or remove it from ${hostRoot} (${detail}). Remove it before the next update, which would otherwise move back to ${pending.fromVersion}.\n`,
    )
  })
}

export interface RecoveryInput {
  readonly system: ServerSystem
  /** `--check` only reports, so it refuses instead of moving back. */
  readonly checkOnly: boolean
  /** Under `--check`, the run that holds the update lock, when one does: its marker is live. */
  readonly running?: { readonly pid?: number }
  readonly ifIdle: boolean
  readonly progress: (line: string) => Promise<void>
  readonly host: InstallHostControl
}

/** Moves `current` from the unchecked version back to the one the update came from. */
async function moveBack(input: RecoveryInput, pending: PendingUpdate, hostRoot: string) {
  const { system, host } = input
  const mode: HostStartMode = (await Effect.runPromise(serviceRunsHost(system)))
    ? 'service'
    : 'on-demand'
  const stoppedHostInstanceId = await host.probeHostInstance().catch(() => null)
  await input.progress(`Stopping the Session Host of OpenWaggle ${pending.to}…`)
  await stopHostBeforeSwap({ stopHost: host.stopHost, ifIdle: input.ifIdle })
  const hold = host.holdInterruptions()
  try {
    await runPlatform(pointCurrentAt(hostRoot, pending.from))
    return await startAndCheck({
      system,
      mode,
      launcher: system.join(hostRoot, pending.from, HOST_LAYOUT_FILES.launcher),
      version: pending.fromVersion,
      stoppedHostInstanceId,
      clock: host,
    })
  } finally {
    hold.release()
  }
}

/** --check changes nothing: it only says what the next update will do. */
function reportForCheck(input: RecoveryInput, pending: PendingUpdate, unchecked: boolean) {
  if (!unchecked) return
  if (input.running) throw updateRunning(input.running.pid, pending)
  throw new CliError(
    'conflict',
    `An earlier openwaggle update to ${pending.to} stopped before its Session Host answered. Run openwaggle update to move back to ${pending.fromVersion}.`,
  )
}

function updateRunning(pid: number | undefined, pending: PendingUpdate) {
  const who = pid === undefined ? 'Another OpenWaggle update' : `OpenWaggle process ${String(pid)}`
  return new CliError(
    'conflict',
    `${who} is updating the Session Host to ${pending.to} right now. Run openwaggle update --check again once it finishes.`,
  )
}

/** Removes a marker that cannot be read, or one whose update finished: its new Host answered. */
async function clearFinishedMarker(
  input: RecoveryInput,
  pending: PendingUpdate | 'invalid',
  hostRoot: string,
) {
  if (input.checkOnly) return
  if (pending === 'invalid') {
    input.host.writeStderr(`Removed ${PENDING_UPDATE_FILE_NAME}, which could not be read.\n`)
  }
  await runPlatform(clearPendingUpdate(hostRoot))
}

/**
 * Finishes what an interrupted update left. When `current` still names the version it moved to,
 * this moves back and ends the command, so the user sees it. When `current` names anything else
 * (the version it came from, or one `install.sh --server` installed since), only the unchecked
 * folder and the marker remain, and the update goes on.
 */
export async function recoverInterruptedUpdate(input: RecoveryInput) {
  const { system, host } = input
  const { hostRoot } = linuxInstallPaths(system)
  const pending = await runPlatform(readPendingUpdate(hostRoot))
  if (pending === null) return
  if (pending === 'invalid' || pending.answered) {
    await clearFinishedMarker(input, pending, hostRoot)
    return
  }
  const [current, fromInstalled] = await Promise.all([
    runPlatform(readCurrentHostVersion(hostRoot)),
    Effect.runPromise(
      system.exists(system.join(hostRoot, pending.from, HOST_LAYOUT_FILES.launcher)),
    ),
  ])
  // Only the version the interrupted update moved to is unchecked; any other `current` was put
  // there since, and moving back from it would downgrade it.
  const onUnchecked = current?.name === pending.to && pending.to !== pending.from
  const unchecked = onUnchecked && fromInstalled
  if (input.checkOnly) {
    reportForCheck(input, pending, unchecked)
    return
  }
  const health = unchecked ? await moveBack(input, pending, hostRoot) : undefined
  const currentName = unchecked ? pending.from : current?.name
  if (currentName === pending.to) {
    host.writeStderr(
      `An earlier openwaggle update to ${pending.to} stopped before its Session Host answered, and ${pending.fromVersion} is no longer installed to move back to, so OpenWaggle stays on ${pending.to}.\n`,
    )
  } else {
    await removeDirectory(system.join(hostRoot, pending.to))
  }
  await runPlatform(clearPendingUpdate(hostRoot))
  if (!health) return
  const after = health.healthy
    ? ', whose Session Host is running again'
    : `, but its Session Host did not answer either (${describeUnhealthy(health.observation, pending.fromVersion)}). Check openwaggle status`
  throw new CliError(
    'internal',
    `An earlier openwaggle update to ${pending.to} stopped before its Session Host answered, so OpenWaggle moved back to ${pending.fromVersion}${after}. Run openwaggle update again to retry.`,
  )
}
