import { existsSync, fstatSync, readlinkSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import type { UpdateChannel } from '@shared/types/update-channel'
import { renderSystemdUnit } from '../systemd-service'
import type { StandaloneUpdateDependencies } from '../standalone-update-cli'
import type { FlockOutcome, TryFlock } from '../standalone-update-lock'
import {
  checksumsFor,
  fakeReleaseServer,
  installHostVersion,
  liveServerSystem,
  makeHostTarball,
  makeTemporaryDirectory,
} from './standalone-update.test-support'

export const SERVICE = 'openwaggle-host.service'

/** What `current` names, or `(not a link)` when a test put something else there. */
function currentName(hostRoot: string) {
  try {
    return readlinkSync(path.join(hostRoot, 'current'))
  } catch {
    return '(not a link)'
  }
}
/**
 * A stand-in for `flock -n` on an open file, which macOS lacks. The lock belongs to one open
 * descriptor of the lock file at a time, until that descriptor closes: a closed descriptor, or one
 * whose number now names another file, no longer holds it. The same number tried again is a new
 * open of the file, since two open descriptors never share a number.
 *
 * Its limit: it tells holders apart by descriptor number in this process, not by open file
 * description as the kernel does, so it cannot see a lock another process or a dup() holds.
 * `scripts/__tests__/standalone-update-flock.integration.test.ts` runs the real flock on Linux.
 */
export function fakeFlock() {
  const state: {
    holder: { readonly fd: number; readonly ino: number } | undefined
    /** Set to answer every try with this instead. */
    outcome: FlockOutcome | undefined
    readonly tried: number[]
  } = { holder: undefined, outcome: undefined, tried: [] }
  const stillOpen = (holder: { readonly fd: number; readonly ino: number }) => {
    try {
      return fstatSync(holder.fd).ino === holder.ino
    } catch {
      return false
    }
  }
  const tryFlockFake: TryFlock = async (fd) => {
    state.tried.push(fd)
    if (state.outcome !== undefined) return state.outcome
    const { holder } = state
    if (holder !== undefined && holder.fd !== fd && stillOpen(holder)) return 'busy'
    state.holder = { fd, ino: fstatSync(fd).ino }
    return 'held'
  }
  /** Whether a descriptor still holds the lock. */
  const held = () => state.holder !== undefined && stillOpen(state.holder)
  return { state, tryFlock: tryFlockFake, held }
}

export interface Scenario {
  readonly checksum?: string
  readonly stopState?: string
  /** Versions whose Session Host never answers. */
  readonly broken?: readonly string[]
  readonly service?: boolean
  readonly appImage?: boolean
  readonly extraVersions?: readonly string[]
  /** A version whose `status --json` hangs for `ms`, or until its timeout kills it. */
  readonly hanging?: { readonly version: string; readonly ms: number }
  /** Versions whose Session Host starts but never reports itself running. */
  readonly silent?: readonly string[]
  /** Whether `openwaggle host stop --wait --json` fails. */
  readonly stopFails?: boolean
  /** Runs when a version's `status --json` first reports its Host running. */
  readonly onRunning?: (version: string, hostRoot: string) => void
}

/**
 * A standalone install of 1.0.0 in a temporary home, a release server offering 1.1.0, and a
 * Session Host simulated through the commands the update runs: `systemctl --user` and each
 * version's `openwaggle host start|stop` and `status --json`.
 */
export async function setUp(scenario: Scenario = {}) {
  const home = await makeTemporaryDirectory('openwaggle-update-home-')
  const hostRoot = path.join(home, '.local', 'lib', 'openwaggle', 'host')
  await installHostVersion(hostRoot, '1.0.0')
  for (const version of scenario.extraVersions ?? []) {
    await fs.mkdir(path.join(hostRoot, version), { recursive: true })
  }
  const tarball = await makeHostTarball({ version: '1.1.0' })
  const server = fakeReleaseServer([
    {
      tag: 'v1.1.0',
      files: {
        [tarball.fileName]: tarball.bytes,
        'SHA256SUMS.txt': checksumsFor({ [tarball.fileName]: scenario.checksum ?? tarball.sha256 }),
      },
    },
  ])
  if (scenario.service) {
    const unitPath = path.join(home, '.config', 'systemd', 'user', SERVICE)
    await fs.mkdir(path.dirname(unitPath), { recursive: true })
    await fs.writeFile(
      unitPath,
      renderSystemdUnit({
        kind: 'standalone',
        launcherPath: path.join(hostRoot, 'current', 'bin', 'openwaggle'),
        hostRoot,
      }),
    )
  }
  if (scenario.appImage) {
    const appImage = path.join(home, '.local', 'lib', 'openwaggle', 'OpenWaggle.AppImage')
    await fs.writeFile(appImage, '', { mode: 0o755 })
  }
  const host: { running: string | null; instance: number; silent: boolean } = {
    running: '1.0.0',
    instance: 1,
    silent: false,
  }
  const clock: { now: number; statusTimeouts: number[] } = { now: 0, statusTimeouts: [] }
  const flock = fakeFlock()
  const hold: { active: boolean; log: string[]; markedAtStart: boolean[] } = {
    active: false,
    log: [],
    markedAtStart: [],
  }
  const start = (version: string) => {
    hold.log.push(`start ${version}${hold.active ? ' (held)' : ''}`)
    hold.markedAtStart.push(existsSync(path.join(hostRoot, '.pending-update.json')))
    host.instance += 1
    host.running = scenario.broken?.includes(version) ? null : version
    host.silent = scenario.silent?.includes(version) === true
    return host.running !== null
  }
  const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
  const status = (version: string, timeoutMs: number) => {
    clock.statusTimeouts.push(timeoutMs)
    if (scenario.hanging?.version === version) {
      const hung = Math.min(scenario.hanging.ms, timeoutMs)
      clock.now += hung
      return { exitCode: 124, stdout: '', stderr: `Command timed out after ${String(hung)}ms.` }
    }
    const state =
      host.running === null || host.silent ? { state: 'not-running' } : { state: 'running' }
    if (state.state === 'running') scenario.onRunning?.(version, hostRoot)
    const result = { version, host: { ...state, hostInstanceId: `host-${String(host.instance)}` } }
    return ok(JSON.stringify({ result }))
  }
  const { system, calls } = await liveServerSystem({
    home,
    systemd: scenario.service === true,
    onExec: (command, args, options) => {
      if (command === 'systemctl') {
        if (args[1] === 'restart') {
          return start(readlinkSync(path.join(hostRoot, 'current'))) ? ok() : undefined
        }
        return ok()
      }
      const version = path.relative(hostRoot, command).split(path.sep)[0] ?? ''
      if (args.join(' ') === 'host start --json') {
        return start(version) ? ok() : { exitCode: 8, stdout: '', stderr: 'Host did not start' }
      }
      if (args.join(' ') === 'host stop --wait --json') {
        if (scenario.stopFails) return { exitCode: 7, stdout: '', stderr: 'Host did not exit' }
        host.running = null
      }
      if (args.join(' ') !== 'status --json') return ok()
      return status(version, options?.timeoutMs ?? 0)
    },
  })
  const output = { stdout: '', stderr: '' }
  let savedChannel: UpdateChannel = 'stable'
  const dependencies: StandaloneUpdateDependencies = {
    system: Effect.succeed(system),
    fetch: vi.fn(server.fetch),
    env: { releasesApiUrl: server.releasesApiUrl },
    arch: 'x64',
    assertMayUpdate: vi.fn(),
    readChannel: vi.fn(async (requested: UpdateChannel | undefined) => {
      if (requested) savedChannel = requested
      return savedChannel
    }),
    probeHostInstance: async () => (host.running ? `host-${String(host.instance)}` : null),
    stopHost: vi.fn(async (_options: { readonly ifIdle: boolean }) => {
      const state = scenario.stopState ?? 'stopped'
      if (state === 'stopped') host.running = null
      return state
    }),
    wait: async (ms) => {
      clock.now += ms
    },
    now: () => clock.now,
    tryFlock: flock.tryFlock,
    holdInterruptions: () => {
      hold.log.push(`hold at ${currentName(hostRoot)}`)
      hold.active = true
      return {
        release: () => {
          hold.log.push(`release at ${currentName(hostRoot)}`)
          hold.active = false
        },
      }
    },
    writeStdout: async (text: string) => {
      output.stdout += text
    },
    writeStderr: (text: string) => {
      output.stderr += text
    },
  }
  const current = () => fs.readlink(path.join(hostRoot, 'current'))
  const versions = async () =>
    (await fs.readdir(hostRoot)).filter((name) => /^\d/u.test(name)).sort()
  return {
    hostRoot,
    dependencies,
    output,
    calls,
    host,
    hold,
    clock,
    flock,
    current,
    versions,
  }
}
