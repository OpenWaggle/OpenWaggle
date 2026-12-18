/**
 * The AppImage Host launcher (ADR 0090), the repository's script that the app ships as a resource,
 * read from a fake app's resources as the app reads it, against the fakes of
 * `appimage-session-host-launcher-fakes.ts`.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../application-cli-arguments'
import { appImageSessionHostLauncherSourcePath } from '../../test-support/appimage-session-host-launcher-source'
import {
  APPIMAGE_SESSION_HOST_LAUNCHER_RESOURCE,
  appImageSessionHostLauncherPath,
  sessionHostLaunchCommand,
} from '../session-host-launch-command'
import {
  exists,
  FAKE_FUSERMOUNT,
  FAKE_HOST,
  FAKE_MOUNTPOINT,
  FAKE_RUNTIME,
  FAKE_SETSID,
  hostFields,
  isAlive,
  killQuietly,
} from './appimage-session-host-launcher-fakes'

const POLL_MS = 25
const WAIT_MS = 15_000
const SETTLE_MS = 300
const TEST_TIMEOUT_MS = 60_000
/** Where sh, perl, mktemp and the other tools the scripts use live on macOS and Linux. */
const SYSTEM_PATH = '/usr/bin:/bin'
/** The launcher's folder in the Host's user data (`scripts/appimage-session-host.sh`). */
const WORK_FOLDER = 'session-host-appimage'

let root = ''

async function writeExecutable(filePath: string, content: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, content, { mode: 0o755 })
}

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'appimage-host-')))
  await writeExecutable(path.join(root, 'OpenWaggle.AppImage'), FAKE_RUNTIME)
  await writeExecutable(path.join(root, 'fake-host'), FAKE_HOST)
  await writeExecutable(path.join(root, 'bin', 'fusermount3'), FAKE_FUSERMOUNT)
  await writeExecutable(path.join(root, 'bin', 'mountpoint'), FAKE_MOUNTPOINT)
  await writeExecutable(path.join(root, 'bin', 'setsid'), FAKE_SETSID)
  await fs.mkdir(path.join(root, 'app-mount', 'resources', 'app.asar'), { recursive: true })
  await fs.copyFile(
    appImageSessionHostLauncherSourcePath,
    path.join(root, 'app-mount', 'resources', APPIMAGE_SESSION_HOST_LAUNCHER_RESOURCE),
  )
})

const STARTED_KINDS: ReadonlySet<string> = new Set(['launcher', 'host', 'mounter'])

// Every process a test started, with the groups they lead, is gone before the folder is removed:
// a launcher still unmounting wrote to the log during the removal (ENOTEMPTY on Linux CI).
afterEach(async () => {
  const started = new Set<number>()
  for (const line of await logLines()) {
    const [kind, pid] = line.split(' ')
    if (kind !== undefined && STARTED_KINDS.has(kind) && pid) started.add(Number(pid))
  }
  for (const pid of started) {
    killQuietly(-pid, 'SIGKILL')
    killQuietly(pid, 'SIGKILL')
  }
  await waitFor(async () => ([...started].some(isAlive) ? undefined : true))
  await fs.rm(root, { recursive: true, force: true })
})

async function logLines() {
  const text = await fs.readFile(path.join(root, 'log'), 'utf8').catch(() => '')
  return text.split('\n').filter((line) => line.length > 0)
}

async function waitFor<T>(read: () => Promise<T | undefined>) {
  const deadline = Date.now() + WAIT_MS
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  throw new Error(`Timed out; log:\n${(await logLines()).join('\n')}`)
}

const logLine = (prefix: string) => async () =>
  (await logLines()).find((line) => line.startsWith(prefix))

function workFolder() {
  return path.join(root, 'user-data', WORK_FOLDER)
}

async function workRuns() {
  const entries = await fs.readdir(workFolder()).catch(() => [])
  return entries.filter((entry) => entry.startsWith('run.'))
}

/**
 * Starts the launch the way the desktop app does, detached in a session of its own, from an "app"
 * process in its own group that the test can quit.
 */
async function launchFromApp(environment: Readonly<Record<string, string>> = {}) {
  const appMount = path.join(root, 'app-mount')
  const target = {
    platform: 'linux' as const,
    isPackaged: true,
    appImagePath: path.join(root, 'OpenWaggle.AppImage'),
    appPath: path.join(appMount, 'resources', 'app.asar'),
  }
  const launcherPath = appImageSessionHostLauncherPath(target)
  if (launcherPath === undefined) throw new Error('Expected an AppImage launch.')
  const launch = sessionHostLaunchCommand({
    ...target,
    executablePath: path.join(appMount, 'openwaggle'),
    appImageLauncher: await fs.readFile(launcherPath, 'utf8'),
  })
  const app = spawn(
    '/bin/sh',
    [
      '-c',
      '"$@" </dev/null >/dev/null 2>&1 & wait',
      'app',
      'setsid',
      launch.command,
      ...launch.args,
    ],
    {
      detached: true,
      stdio: 'ignore',
      env: {
        PATH: `${path.join(root, 'bin')}:${SYSTEM_PATH}`,
        OPENWAGGLE_USER_DATA_DIR: path.join(root, 'user-data'),
        FAKE_ROOT: root,
        FAKE_LOG: path.join(root, 'log'),
        FAKE_HOST: path.join(root, 'fake-host'),
        APPIMAGE_EXTRACT_AND_RUN: '1',
        ...launch.environment,
        ...environment,
      },
    },
  )
  const pid = app.pid
  if (pid === undefined) throw new Error('The app did not start.')
  return { quit: () => killQuietly(-pid, 'SIGHUP') }
}

describe('a packaged AppImage starting its Session Host as Node (ADR 0090)', () => {
  it(
    'runs the Host from a mount of its own that outlives the app, and unmounts it after the Host',
    async () => {
      const app = await launchFromApp()
      const mounterLine = await waitFor(logLine('mounter '))
      const [, mounterPid, mount] = mounterLine.split(' ')
      const mounter = Number(mounterPid)
      const hostLine = await waitFor(logLine('host '))
      const host = hostFields(hostLine)

      expect(host.executable).toBe(`${mount}/openwaggle`)
      expect(hostLine).toContain('run-as-node=1 compile-cache-off=1')
      expect(hostLine).toContain(`appimage=${path.join(root, 'OpenWaggle.AppImage')} `)
      expect(hostLine).toContain('extract-and-run= ')
      expect(hostLine).toContain(
        `args=${HOST_NODE_EXPOSE_GC_OPTION} ${mount}/resources/app.asar/out/main/host-boot.js`,
      )

      // The app quits: its group is signalled and its own mount goes away.
      app.quit()
      await fs.rm(path.join(root, 'app-mount'), { recursive: true, force: true })
      // A stop sent to every process, as systemd's default is, does not unmount under the Host.
      killQuietly(mounter, 'SIGTERM')
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))

      expect(isAlive(host.pid)).toBe(true)
      expect(isAlive(mounter)).toBe(true)
      expect(await exists(`${mount}/resources/app.asar/out/main/host-boot.js`)).toBe(true)

      killQuietly(host.pid, 'SIGTERM')
      await waitFor(async () => ((await workRuns()).length === 0 ? true : undefined))
      const lines = await logLines()

      expect(lines).toContain('host stopped')
      expect(lines).toContain(`fusermount3 -uz ${mount}`)
      expect(lines).toContain('mounter stopped')
      expect(lines).not.toContain('mounter unmounted-on-term')
      expect(await exists(mount ?? '')).toBe(false)
      await waitFor(async () => (isAlive(mounter) ? undefined : true))
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'extracts the image into the Host folder without FUSE, and removes it after the Host',
    async () => {
      await launchFromApp({ FAKE_NO_FUSE: '1' })
      const host = hostFields(await waitFor(logLine('host ')))
      const [run] = await workRuns()
      const extraction = path.join(workFolder(), run ?? '', 'squashfs-root')

      expect(host.executable).toBe(`${extraction}/openwaggle`)
      expect((await fs.stat(workFolder())).mode & 0o777).toBe(0o700)

      killQuietly(host.pid, 'SIGTERM')
      await waitFor(async () => ((await workRuns()).length === 0 ? true : undefined))

      expect(await logLines()).not.toContainEqual(expect.stringMatching(/^fusermount3/u))
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'removes the folder a killed launcher left, and keeps a running one',
    async () => {
      const finished = spawn('/bin/sh', ['-c', 'exit 0'])
      await new Promise((resolve) => finished.once('exit', resolve))
      const left = path.join(workFolder(), `run.${finished.pid}`)
      const running = path.join(workFolder(), `run.${process.pid}`)
      await fs.mkdir(left, { recursive: true })
      await fs.mkdir(running, { recursive: true })

      await launchFromApp()
      const host = hostFields(await waitFor(logLine('host ')))

      expect(await exists(left)).toBe(false)
      expect(await exists(running)).toBe(true)
      killQuietly(host.pid, 'SIGTERM')
      await waitFor(async () => ((await workRuns()).length === 1 ? true : undefined))
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'stops the mounter of a killed launcher whose Host exited, and keeps one whose Host runs',
    async () => {
      await launchFromApp()
      const [, mounterPid, mount] = (await waitFor(logLine('mounter '))).split(' ')
      const mounter = Number(mounterPid)
      const killedHost = hostFields(await waitFor(logLine('host ')))
      const [run] = await workRuns()
      // The launcher and its Host are killed: nothing ran their cleanup.
      killQuietly(Number(run?.slice('run.'.length)), 'SIGKILL')
      killQuietly(killedHost.pid, 'SIGKILL')
      await waitFor(async () => (isAlive(killedHost.pid) ? undefined : true))
      const hostRuns = path.join(workFolder(), 'run.999999')
      await fs.mkdir(hostRuns, { recursive: true })
      await fs.writeFile(path.join(hostRuns, 'host'), `${String(process.pid)}\n`)

      expect(isAlive(mounter)).toBe(true)
      await launchFromApp()
      await waitFor(async () => (isAlive(mounter) ? undefined : true))
      // The new launch removes the old folder before it mounts again.
      await waitFor(async () =>
        (await logLines()).filter((line) => line.startsWith('host ')).length > 1 ? true : undefined,
      )

      const lines = await logLines()
      expect(lines).toContain(`fusermount3 -uz ${mount}`)
      expect(lines).toContain('mounter stopped')
      expect(await exists(path.join(workFolder(), run ?? ''))).toBe(false)
      expect(await exists(hostRuns)).toBe(true)
      const hosts = lines.filter((line) => line.startsWith('host ')).map(hostFields)
      for (const host of hosts) killQuietly(host.pid, 'SIGTERM')
      // The second launcher unmounts and removes its folder; only the running Host's is left.
      await waitFor(async () =>
        (await workRuns()).join() === path.basename(hostRuns) ? true : undefined,
      )
    },
    TEST_TIMEOUT_MS,
  )

  // PR #640 review: a folder left where the mount was is no mount; the id it names may be reused.
  it(
    'leaves alone the mounter a killed launcher names once its image is no longer mounted',
    async () => {
      await launchFromApp()
      const [, mounterPid, mount] = (await waitFor(logLine('mounter '))).split(' ')
      const mounter = Number(mounterPid)
      const killedHost = hostFields(await waitFor(logLine('host ')))
      const [run] = await workRuns()
      killQuietly(Number(run?.slice('run.'.length)), 'SIGKILL')
      killQuietly(killedHost.pid, 'SIGKILL')
      await waitFor(async () => (isAlive(killedHost.pid) ? undefined : true))
      // Unmounted, as by the system, leaving its folder: the mount point check now says no.
      await fs.rm(path.join(mount ?? '', 'openwaggle'))

      await launchFromApp()
      await waitFor(async () =>
        (await logLines()).filter((line) => line.startsWith('host ')).length > 1 ? true : undefined,
      )

      expect(isAlive(mounter)).toBe(true)
      expect(await logLines()).not.toContain(`fusermount3 -uz ${mount}`)
      expect(await exists(path.join(workFolder(), run ?? ''))).toBe(false)
    },
    TEST_TIMEOUT_MS,
  )
})
