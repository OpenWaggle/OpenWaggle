/**
 * The AppImage Host launcher (ADR 0090), the repository's script that the app ships as a resource,
 * on the bench of `appimage-session-host-launcher-bench.ts`.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../application-cli-arguments'
import { exists, hostFields, isAlive, killQuietly } from './appimage-session-host-launcher-fakes'
import { registerLauncherBench } from './appimage-session-host-launcher-bench'

const SETTLE_MS = 300
const TEST_TIMEOUT_MS = 60_000

const {
  root,
  logLines,
  waitFor,
  logLine,
  workFolder,
  workRuns,
  pathWithoutMountpoint,
  launchFromApp,
} = registerLauncherBench()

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
      expect(hostLine).toContain(`appimage=${path.join(root(), 'OpenWaggle.AppImage')} `)
      expect(hostLine).toContain('extract-and-run= ')
      expect(hostLine).toContain(
        `args=${HOST_NODE_EXPOSE_GC_OPTION} ${mount}/resources/app.asar/out/main/host-boot.js`,
      )

      // The app quits: its group is signalled and its own mount goes away.
      app.quit()
      await fs.rm(path.join(root(), 'app-mount'), { recursive: true, force: true })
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

  // PR #640 review 2: mountinfo names a mount point by its resolved path, and the mount the runtime
  // printed may run through a symbolic link; a system may have no mountpoint(1).
  it(
    'stops the mounter of a killed launcher through mountinfo where mountpoint(1) is missing',
    async () => {
      // The mounts are made under a folder with a space, through a link to it.
      const mounts = path.join(root(), 'real mounts')
      await fs.mkdir(mounts)
      await fs.symlink(mounts, path.join(root(), 'linked'))
      const mountinfo = path.join(root(), 'mountinfo')
      const environment = {
        PATH: await pathWithoutMountpoint(),
        FAKE_ROOT: path.join(root(), 'linked'),
        OPENWAGGLE_TEST_MOUNTINFO: mountinfo,
      }
      await launchFromApp(environment)
      const mounterLine = await waitFor(logLine('mounter '))
      const [, mounterPid] = mounterLine.split(' ')
      const mount = mounterLine.slice(`mounter ${mounterPid ?? ''} `.length)
      const mounter = Number(mounterPid)
      const killedHost = hostFields(await waitFor(logLine('host ')))
      const [run] = await workRuns()
      killQuietly(Number(run?.slice('run.'.length)), 'SIGKILL')
      killQuietly(killedHost.pid, 'SIGKILL')
      await waitFor(async () => (isAlive(killedHost.pid) ? undefined : true))
      const resolved = path.join(mounts, path.basename(mount)).replaceAll(' ', '\\040')
      await fs.writeFile(
        mountinfo,
        `22 1 0:21 / / rw - ext4 /dev/sda1 rw\n61 22 0:52 / ${resolved} ro,nosuid master:1 - fuse.${path.basename(mount)} ${path.basename(mount)} ro\n`,
      )

      expect(mount.startsWith(path.join(root(), 'linked'))).toBe(true)
      await launchFromApp(environment)
      await waitFor(async () => (isAlive(mounter) ? undefined : true))
      // The new launch removes the old folder before it mounts again.
      await waitFor(async () =>
        (await logLines()).filter((line) => line.startsWith('host ')).length > 1 ? true : undefined,
      )

      const lines = await logLines()
      expect(lines).toContain(`fusermount3 -uz ${mount}`)
      expect(lines).toContain('mounter stopped')
      expect(await exists(path.join(workFolder(), run ?? ''))).toBe(false)
    },
    TEST_TIMEOUT_MS,
  )
})
