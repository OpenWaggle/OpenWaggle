import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { renderDesktopHostServiceScript } from '../systemd-unit-render'

const execFileAsync = promisify(execFile)
const PRIVATE_MODE = 0o700
const WORK_FOLDER = /^service\.\d+$/u
/** Where sh, perl, mktemp and the other tools the script runs live on macOS and Linux. */
const SYSTEM_PATH = '/usr/bin:/bin'

/**
 * A fake AppImage: `--appimage-mount` fails unless FAKE_MOUNT names a folder to "mount", and
 * `--appimage-extract` unpacks a Host that only records where it runs. The Host lists the
 * runtime and disk folders while it runs, since the script removes its folders when it exits.
 */
async function writeFakeApp(root: string) {
  const host = `#!/bin/sh
{
  printf 'appdir %s\\n' "$APPDIR"
  printf 'runtime %s\\n' "$(ls "$XDG_RUNTIME_DIR/openwaggle-appimage" | tr '\\n' ' ')"
  printf 'disk %s\\n' "$(ls "$FAKE_DISK" 2>/dev/null | tr '\\n' ' ')"
} > "$FAKE_LOG"
`
  await fs.writeFile(path.join(root, 'host.sh'), host, { mode: 0o755 })
  const app = path.join(root, 'OpenWaggle.AppImage')
  await fs.writeFile(
    app,
    `#!/bin/sh
case "$1" in
  --appimage-mount)
    [ -n "\${FAKE_MOUNT:-}" ] || exit 1
    mkdir -p "$FAKE_MOUNT"
    cp "${path.join(root, 'host.sh')}" "$FAKE_MOUNT/OpenWaggle"
    echo "$FAKE_MOUNT"
    exec sleep 30
    ;;
  --appimage-extract)
    mkdir -p squashfs-root
    cp "${path.join(root, 'host.sh')}" squashfs-root/OpenWaggle
    ;;
esac
`,
    { mode: 0o755 },
  )
  return app
}

async function logFields(log: string) {
  const lines = (await fs.readFile(log, 'utf8')).trim().split('\n')
  const field = (name: string) =>
    lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1) ?? ''
  return {
    appdir: field('appdir'),
    runtime: field('runtime').trim().split(' ').filter(Boolean),
    disk: field('disk').trim().split(' ').filter(Boolean),
  }
}

describe('the desktop Host service script (ADR 0095)', () => {
  const cleanups: (() => Promise<void>)[] = []

  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.()
  })

  async function bench() {
    const root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-desktop-service-')),
    )
    cleanups.push(() => fs.rm(root, { recursive: true, force: true }))
    const home = path.join(root, 'home')
    const runtime = path.join(root, 'runtime')
    const shared = path.join(root, 'tmp')
    const stubs = path.join(root, 'stubs')
    await Promise.all([home, runtime, shared, stubs].map((dir) => fs.mkdir(dir)))
    const app = await writeFakeApp(root)
    const script = path.join(root, 'desktop-host-service.sh')
    await fs.writeFile(script, renderDesktopHostServiceScript(app), { mode: 0o755 })
    const disk = path.join(home, '.local', 'state', 'openwaggle', 'session-host-appimage')
    const log = path.join(root, 'host.log')
    const run = (environment: Readonly<Record<string, string>> = {}) =>
      execFileAsync('/bin/sh', [script], {
        cwd: root,
        env: {
          PATH: `${stubs}:${SYSTEM_PATH}`,
          HOME: home,
          XDG_RUNTIME_DIR: runtime,
          TMPDIR: shared,
          FAKE_DISK: disk,
          FAKE_LOG: log,
          ...environment,
        },
      })
    return { root, runtime, shared, stubs, disk, log, run }
  }

  it('extracts a FUSE-less image on disk in XDG_STATE_HOME, never in the XDG_RUNTIME_DIR tmpfs', async () => {
    const { runtime, shared, disk, log, run } = await bench()
    // A folder a killed service left, and one whose service still runs (this test's process)
    const finished = await execFileAsync('/bin/sh', ['-c', 'echo $$'])
    const stale = path.join(disk, `service.${finished.stdout.trim()}`)
    const running = path.join(disk, `run.${process.pid}`)
    await fs.mkdir(path.join(stale, 'squashfs-root'), { recursive: true })
    await fs.mkdir(running, { recursive: true })

    await run()

    const fields = await logFields(log)
    expect(path.basename(path.dirname(fields.appdir))).toMatch(WORK_FOLDER)
    expect(path.dirname(path.dirname(fields.appdir))).toBe(disk)
    expect(fields.appdir.endsWith('/squashfs-root')).toBe(true)
    expect((await fs.stat(disk)).mode & 0o777).toBe(PRIVATE_MODE)
    // The runtime folder only holds the small mount bookkeeping folder
    expect(fields.runtime).toHaveLength(1)
    expect(fields.runtime[0]).toMatch(WORK_FOLDER)
    expect(await fs.readdir(disk)).toEqual([`run.${process.pid}`])
    expect(await fs.readdir(path.join(runtime, 'openwaggle-appimage'))).toEqual([])
    expect(await fs.readdir(shared)).toEqual([])
  })

  it('prefers the user data folder, then XDG_STATE_HOME, for the extraction', async () => {
    const { root, disk, log, run } = await bench()
    const userData = path.join(root, 'user-data')
    await run({ OPENWAGGLE_USER_DATA_DIR: userData })
    expect(path.dirname(path.dirname((await logFields(log)).appdir))).toBe(
      path.join(userData, 'session-host-appimage'),
    )

    const state = path.join(root, 'state')
    await run({ XDG_STATE_HOME: state })
    expect(path.dirname(path.dirname((await logFields(log)).appdir))).toBe(
      path.join(state, 'openwaggle', 'session-host-appimage'),
    )

    // A relative XDG_STATE_HOME counts as unset, as the XDG spec says
    await run({ XDG_STATE_HOME: 'relative-state' })
    expect(path.dirname(path.dirname((await logFields(log)).appdir))).toBe(disk)
    await expect(fs.access(path.join(root, 'relative-state'))).rejects.toThrow()
  })

  it('keeps a FUSE mount in XDG_RUNTIME_DIR and writes nothing to disk', async () => {
    const { root, runtime, stubs, disk, log, run } = await bench()
    // Starts the mounter in a process group of its own, as setsid does, so the script stops it
    await fs.writeFile(
      path.join(stubs, 'setsid'),
      `#!/bin/sh\nexec perl -e 'setpgrp(0, 0); exec @ARGV or die' -- "$@"\n`,
      { mode: 0o755 },
    )
    const mount = path.join(root, 'mount')

    await run({ FAKE_MOUNT: mount })

    const fields = await logFields(log)
    expect(fields.appdir).toBe(mount)
    expect(fields.runtime).toHaveLength(1)
    expect(fields.runtime[0]).toMatch(WORK_FOLDER)
    expect(fields.disk).toEqual([])
    expect(await fs.readdir(disk)).toEqual([])
    expect(await fs.readdir(path.join(runtime, 'openwaggle-appimage'))).toEqual([])
  })
})
