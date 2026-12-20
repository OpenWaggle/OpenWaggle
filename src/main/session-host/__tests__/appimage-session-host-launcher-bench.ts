/**
 * The AppImage Host launcher's test bench (ADR 0090): a fake app with the repository's launcher in
 * its resources, read from there as the app reads it, the fakes of
 * `appimage-session-host-launcher-fakes.ts` on PATH, and the launch the desktop app makes.
 * `registerLauncherBench` registers its setup and teardown with vitest.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach } from 'vitest'
import { appImageSessionHostLauncherSourcePath } from '../../test-support/appimage-session-host-launcher-source'
import {
  APPIMAGE_SESSION_HOST_LAUNCHER_RESOURCE,
  appImageSessionHostLauncherPath,
  sessionHostLaunchCommand,
} from '../session-host-launch-command'
import {
  FAKE_FUSERMOUNT,
  FAKE_HOST,
  FAKE_MOUNTPOINT,
  FAKE_RUNTIME,
  FAKE_SETSID,
  isAlive,
  killQuietly,
} from './appimage-session-host-launcher-fakes'

const POLL_MS = 25
const WAIT_MS = 15_000
/** Where sh, perl, mktemp and the other tools the scripts use live on macOS and Linux. */
const SYSTEM_FOLDERS = ['/usr/bin', '/bin']
const SYSTEM_PATH = SYSTEM_FOLDERS.join(':')
/** The tools the launcher and the fakes run, for a PATH of them alone. */
const SYSTEM_TOOLS = [
  'awk',
  'cat',
  'chmod',
  'cp',
  'head',
  'mkdir',
  'mktemp',
  'perl',
  'readlink',
  'realpath',
  'rm',
  'rmdir',
  'sed',
  'sleep',
]
/** The launcher's folder in the Host's user data (`scripts/appimage-session-host.sh`). */
const WORK_FOLDER = 'session-host-appimage'
const STARTED_KINDS: ReadonlySet<string> = new Set(['launcher', 'host', 'mounter'])

async function writeExecutable(filePath: string, content: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, content, { mode: 0o755 })
}

async function systemTool(name: string) {
  for (const folder of SYSTEM_FOLDERS) {
    const candidate = path.join(folder, name)
    if (
      await fs.access(candidate, fs.constants.X_OK).then(
        () => true,
        () => false,
      )
    ) {
      return candidate
    }
  }
  return undefined
}

export function registerLauncherBench() {
  let root = ''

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
   * A PATH of the fakes but `mountpoint`, and of the system tools the scripts run, each through a
   * wrapper of its own: a system without mountpoint(1).
   */
  async function pathWithoutMountpoint() {
    const tools = path.join(root, 'tools')
    const wrap = (name: string, tool: string) =>
      writeExecutable(path.join(tools, name), `#!/bin/sh\nexec ${tool} "$@"\n`)
    // A system without realpath(1) has no wrapper for it: the launcher then uses readlink -f.
    for (const name of SYSTEM_TOOLS) {
      const tool = await systemTool(name)
      if (tool !== undefined) await wrap(name, tool)
    }
    for (const name of ['fusermount3', 'setsid']) await wrap(name, path.join(root, 'bin', name))
    return tools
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

  return {
    root: () => root,
    logLines,
    waitFor,
    logLine,
    workFolder,
    workRuns,
    pathWithoutMountpoint,
    launchFromApp,
  }
}
