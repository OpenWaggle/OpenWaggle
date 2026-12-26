import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { CliError } from '../../src/main/cli-error'
import { PlatformServicesLive } from '../../src/main/platform/platform-services'
import { makeServerSystem } from '../../src/main/adapters/server-cli/server-system'
import { runStandaloneUpdateCli } from '../../src/main/adapters/server-cli/standalone-update-cli'
import {
  tryFlock,
  UPDATE_LOCK_FILE_NAME,
  updateLockBusy,
  withUpdateLock,
} from '../../src/main/adapters/server-cli/standalone-update-lock'
import { setUp } from '../../src/main/adapters/server-cli/__tests__/standalone-update-cli.test-support'
import { removeTemporaryDirectories } from '../../src/main/adapters/server-cli/__tests__/standalone-update.test-support'
import { runInstallerBlock } from '../test-support/installer-blocks'

const HELD_LINE = 'held'
/** Long enough to outlive each test; every one it starts is killed after the test. */
const LINGER_SECONDS = '60'

function hasRealFlock() {
  return (
    process.platform === 'linux' &&
    spawnSync('sh', ['-c', 'command -v flock'], { stdio: 'ignore' }).status === 0
  )
}

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
  await removeTemporaryDirectories()
})

async function hostRoot() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-flock-'))
  cleanups.push(() => fs.rm(directory, { recursive: true, force: true }))
  return directory
}

function lockOf(root: string) {
  return path.join(root, UPDATE_LOCK_FILE_NAME)
}

/** Takes the lock the way `openwaggle update` does, and holds it until the returned release. */
async function holdTypeScriptLock(root: string) {
  const { promise: released, resolve: release } = Promise.withResolvers<void>()
  const { promise: holding, resolve: held } = Promise.withResolvers<void>()
  const run = withUpdateLock({
    hostRoot: root,
    lockFile: lockOf(root),
    flock: tryFlock,
    body: async () => {
      held()
      await released
    },
  })
  await Promise.race([holding, run])
  return { release: async () => (release(), await run) }
}

/** Whether `openwaggle update` could take the lock now; a taker that gets it lets go at once. */
async function typeScriptTakes(root: string) {
  return withUpdateLock({
    hostRoot: root,
    lockFile: lockOf(root),
    flock: tryFlock,
    body: async () => true,
  }).catch((error: unknown) => {
    if (error instanceof CliError && error.kind === 'conflict') return false
    throw error
  })
}

/** Runs `script` after install.sh's server blocks in a bash that prints `held` once it holds. */
function startInstaller(root: string, script: string) {
  const source = spawnSync('sed', [
    '-n',
    '/^# BEGIN TESTABLE SERVER INSTALL/,/^# END TESTABLE SERVER INSTALL/p',
    'scripts/install.sh',
  ]).stdout.toString()
  const child = spawn(
    'bash',
    ['-c', `set -euo pipefail\n${source}\n${script}`, 'installer', root],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  cleanups.push(() => killTree(child))
  return new Promise<ChildProcess>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes(HELD_LINE)) resolve(child)
    })
    child.once('exit', (code) => reject(new Error(`installer exited with ${String(code)}`)))
  })
}

function killTree(child: ChildProcess) {
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
}

/**
 * Writes a script under `root` that signals readiness through a marker file and runs until killed,
 * as a Host does, and returns its path and marker: the path names it for pgrep and pkill, and
 * waiting for the marker proves the child has finished setsid(2) and execve before the launching
 * shell exits (otherwise Effect's scoped process-group cleanup can kill it before setsid(2)).
 */
async function lingerScript(root: string, name: string) {
  const script = path.join(root, name)
  const ready = path.join(root, `${name}.ready`)
  await fs.writeFile(script, `#!/bin/sh\n: > "${ready}"\nwhile :; do sleep 1; done\n`, {
    mode: 0o755,
  })
  cleanups.push(() => {
    spawnSync('pkill', ['-KILL', '-f', script])
  })
  return { script, ready }
}

function waitForReadyCommand(ready: string) {
  return `i=0; while [ ! -f "${ready}" ]; do i=$((i + 1)); [ "$i" -lt 100 ] || exit 1; sleep 0.05; done`
}

function running(script: string) {
  return spawnSync('pgrep', ['-f', script]).status === 0
}

// flock(1) is util-linux: Linux only, so CI's Ubuntu jobs run these and macOS skips them; the
// lock's other paths have unit tests with a stand-in for flock.
describe.runIf(hasRealFlock())('the standalone update lock with a real flock (ADR 0095)', () => {
  it('refuses a second openwaggle update while the first holds the lock', async () => {
    const root = await hostRoot()
    const first = await holdTypeScriptLock(root)
    try {
      expect(await typeScriptTakes(root)).toBe(false)
    } finally {
      await first.release()
    }
    expect(await typeScriptTakes(root)).toBe(true)
  })

  it('probes the lock for --check without creating it or keeping it', async () => {
    const root = await hostRoot()

    expect(await updateLockBusy(lockOf(root), tryFlock)).toBe(false)
    await expect(fs.access(lockOf(root))).rejects.toThrow()

    await fs.writeFile(lockOf(root), '')
    expect(await updateLockBusy(lockOf(root), tryFlock)).toBe(false)
    expect(await typeScriptTakes(root)).toBe(true)

    const update = await holdTypeScriptLock(root)
    try {
      expect(await updateLockBusy(lockOf(root), tryFlock)).toBe(true)
    } finally {
      await update.release()
    }
    expect(await updateLockBusy(lockOf(root), tryFlock)).toBe(false)
  })

  it('refuses openwaggle update and --check while another run holds the lock, then updates', async () => {
    const { dependencies, output, hostRoot: root, current } = await setUp()
    const withRealFlock = { ...dependencies, tryFlock }
    const installer = await holdTypeScriptLock(root)
    try {
      expect(await runStandaloneUpdateCli(['--yes'], withRealFlock)).toBe(6)
      expect(await runStandaloneUpdateCli(['--check'], withRealFlock)).toBe(6)
      expect(output.stderr).toContain(`Another OpenWaggle install or update is changing ${root}`)
      expect(dependencies.stopHost).not.toHaveBeenCalled()
      expect(await current()).toBe('1.0.0')
    } finally {
      await installer.release()
    }
    expect(await runStandaloneUpdateCli(['--yes'], withRealFlock)).toBe(0)
    expect(await current()).toBe('1.1.0')
    expect(await typeScriptTakes(root)).toBe(true)
  })

  it('refuses install.sh while openwaggle update holds the lock', async () => {
    const root = await hostRoot()
    const update = await holdTypeScriptLock(root)
    try {
      const installer = await runInstallerBlock(['SERVER INSTALL'], 'take_host_update_lock "$1"', [
        root,
      ])

      expect('code' in installer ? installer.code : 0).toBe(2)
      expect(installer.stderr).toContain(
        `Another OpenWaggle install or update is changing ${root}.`,
      )
    } finally {
      await update.release()
    }
  })

  it('refuses openwaggle update while install.sh holds the lock, and takes it at once after a SIGKILL', async () => {
    const root = await hostRoot()
    const installer = await startInstaller(
      root,
      `take_host_update_lock "$1"; echo ${HELD_LINE}; exec sleep ${LINGER_SECONDS}`,
    )

    expect(await typeScriptTakes(root)).toBe(false)

    const exited = new Promise((resolve) => installer.once('exit', resolve))
    installer.kill('SIGKILL')
    await exited
    expect(await typeScriptTakes(root)).toBe(true)
  })

  it('lets go when openwaggle update ends, even with a Host it started still running', async () => {
    const root = await hostRoot()
    const host = await lingerScript(root, 'host-started-during-update')
    const system = await Effect.runPromise(
      makeServerSystem().pipe(Effect.provide(PlatformServicesLive)),
    )

    const started = await withUpdateLock({
      hostRoot: root,
      lockFile: lockOf(root),
      flock: tryFlock,
      // As `host start` does: a process in a session of its own that is already running before the
      // command exits, so Effect's scoped process-group cleanup cannot kill it before setsid(2).
      body: () =>
        Effect.runPromise(
          system.exec('sh', [
            '-c',
            `setsid -f "${host.script}" >/dev/null 2>&1 </dev/null; ${waitForReadyCommand(host.ready)}`,
          ]),
        ),
    })

    expect(started.exitCode).toBe(0)
    expect(running(host.script)).toBe(true)
    expect(await typeScriptTakes(root)).toBe(true)
  })

  it('lets go when install.sh ends, even with a process it started still running, but only through without_host_update_lock', async () => {
    const root = await hostRoot()
    const lingering = await lingerScript(root, 'started-by-installer')
    const startClosed = `sh -c '"${lingering.script}" >/dev/null 2>&1 </dev/null & ${waitForReadyCommand(lingering.ready)}'`

    const closed = await runInstallerBlock(
      ['SERVER INSTALL'],
      `take_host_update_lock "$1"; without_host_update_lock ${startClosed}`,
      [root],
    )
    expect('code' in closed ? closed.code : 0).toBe(0)
    expect(running(lingering.script)).toBe(true)
    expect(await typeScriptTakes(root)).toBe(true)

    // The hazard the wrapper guards against: a process that inherits descriptor 9 keeps the lock.
    const leakedLingering = await lingerScript(root, 'leaked-by-installer')
    const startLeaked = `sh -c '"${leakedLingering.script}" >/dev/null 2>&1 </dev/null & ${waitForReadyCommand(leakedLingering.ready)}'`
    const leaked = await runInstallerBlock(
      ['SERVER INSTALL'],
      `take_host_update_lock "$1"; ${startLeaked}`,
      [root],
    )
    expect('code' in leaked ? leaked.code : 0).toBe(0)
    expect(running(leakedLingering.script)).toBe(true)
    expect(await typeScriptTakes(root)).toBe(false)
  })
})

describe('trying the update lock (ADR 0095)', () => {
  it('says flock is missing when it is not on the PATH', async () => {
    const root = await hostRoot()
    const file = await fs.open(lockOf(root), 'a')
    const savedPath = process.env.PATH
    process.env.PATH = root
    try {
      expect(await tryFlock(file.fd)).toEqual({
        failure: 'the flock command (util-linux) is not installed',
      })
    } finally {
      process.env.PATH = savedPath
      await file.close()
    }
  })
})
