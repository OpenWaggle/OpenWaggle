import { ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readEnvironmentValue } from '../../../../environment-paths'
import { getSafeChildEnv } from '../../../../env'
import { CHILD_SCRIPT, PACKAGE_RUNNER_SCRIPT } from '../../../../test-support/script-fixtures'
import { windowsCommandLine } from '../mcp-package-runner-launch'
import { createExecProbe } from '../mcp-package-runner-probe'

const PROBE_TIMEOUT_MS = 1_000
const EXIT_POLL_MS = 50
const EXIT_WAIT_MS = 5_000

const directories: string[] = []
const spawnedPids: number[] = []

afterEach(() => {
  for (const pid of spawnedPids.splice(0)) {
    if (isAlive(pid)) process.kill(pid, 'SIGKILL')
  }
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function exited(pid: number) {
  const deadline = Date.now() + EXIT_WAIT_MS
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true
    await new Promise((resolve) => setTimeout(resolve, EXIT_POLL_MS))
  }
  return false
}

/** What the probe's child needs to start, on each platform. */
function probeEnvironment() {
  return Object.fromEntries(
    Object.entries(getSafeChildEnv()).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value]],
    ),
  )
}

/*
 * Review V1 P3-1: on a probe timeout only the probe's root process (`cmd.exe` on Windows, `npx`
 * elsewhere) was killed, and `npx`'s `node` and any install it started ran on for the Host's life.
 * This runs on Windows too, through `cmd.exe` and `taskkill /T`.
 */
describe('package runner probe timeout', () => {
  it('stops everything the hung probe started, not only its root process', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'ow-runner-probe-'))
    directories.push(directory)
    const pidFile = path.join(directory, 'grandchild.pid')

    const probe = createExecProbe({ timeoutMs: PROBE_TIMEOUT_MS })
    await expect(
      probe({
        command: process.execPath,
        args: [PACKAGE_RUNNER_SCRIPT.hanging, pidFile],
        cwd: directory,
        env: probeEnvironment(),
      }),
    ).rejects.toThrow(/timed out/u)

    const grandchild = Number(readFileSync(pidFile, 'utf8'))
    spawnedPids.push(grandchild)
    expect(await exited(grandchild)).toBe(true)
  })

  // Node's `shell` names `cmd.exe` and runs it as `cmd.exe /d /s /c "<line>"`, verbatim: the probe
  // relies on that for the line it escaped (Node's own `windowsVerbatimArguments`).
  it.runIf(process.platform === 'win32')(
    'hands cmd.exe exactly the line the probe escaped',
    async () => {
      const directory = mkdtempSync(path.join(tmpdir(), 'ow-runner-probe-'))
      directories.push(directory)
      // Node's internal `ChildProcess#spawn` gets the options Node built for the system call.
      const spawn: unknown = Reflect.get(ChildProcess.prototype, 'spawn')
      if (typeof spawn !== 'function') throw new Error('ChildProcess#spawn is not a function')
      const spawned: unknown[] = []
      Reflect.set(ChildProcess.prototype, 'spawn', function (this: unknown, options: unknown) {
        spawned.push(options)
        return Reflect.apply(spawn, this, [options])
      })
      const env = probeEnvironment()
      const args = [CHILD_SCRIPT.print, 'a&b|c<d']

      try {
        await expect(
          createExecProbe({ timeoutMs: EXIT_WAIT_MS })({
            command: process.execPath,
            args,
            cwd: directory,
            env,
          }),
        ).resolves.toBe('a&b|c<d')
        const comSpec = readEnvironmentValue(env, 'ComSpec') ?? 'cmd.exe'
        expect(spawned[0]).toMatchObject({
          file: comSpec,
          args: [comSpec, '/d', '/s', '/c', `"${windowsCommandLine(process.execPath, args)}"`],
          windowsVerbatimArguments: true,
        })
      } finally {
        Reflect.set(ChildProcess.prototype, 'spawn', spawn)
      }
    },
  )

  it('answers with what a probe that exits prints', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'ow-runner-probe-'))
    directories.push(directory)
    const probe = createExecProbe({ timeoutMs: EXIT_WAIT_MS })

    await expect(
      probe({
        command: process.execPath,
        args: [CHILD_SCRIPT.print, 'resolved'],
        cwd: directory,
        env: probeEnvironment(),
      }),
    ).resolves.toBe('resolved')
  })

  /*
   * An expired `npx` resolution falls back to the runner, and npm 11 rejects the root manifest's
   * scoped `pkg>dep` override keys with "Override without name" (an unscoped key gives
   * `EINVALIDTAGNAME` instead). The probe reported only "exited with code 1", so the Host log
   * showed no reason; the runner's stderr carried it.
   *
   * The stand-in writes the reason itself rather than taking it as an argument: `windowsCommandLine`
   * escapes a literal `>` as `^>` inside the quoted argument.
   *
   * Node prints a missing module's name before its stack and the error's properties, so the tail
   * alone said `code: 'MODULE_NOT_FOUND'` without naming the module (#585).
   */
  it.each([
    {
      name: "the runner's own reason",
      script: PACKAGE_RUNNER_SCRIPT.overrideWithoutName,
      reason: /exited with code 1\..*Override without name: @scope\/pkg>dep/u,
    },
    {
      name: 'the module Node could not find, before the last lines',
      script: PACKAGE_RUNNER_SCRIPT.moduleNotFound,
      reason:
        "exited with code 1. Error: Cannot find module 'C:\\work\\node_modules\\npm\\bin\\npx-cli.js' | code: 'MODULE_NOT_FOUND', | requireStack: [] | } | Node.js v24.20.0",
    },
  ])('names $name when the probe exits with a failure', async ({ script, reason }) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'ow-runner-probe-'))
    directories.push(directory)
    const probe = createExecProbe({ timeoutMs: EXIT_WAIT_MS })

    await expect(
      probe({ command: process.execPath, args: [script], cwd: directory, env: probeEnvironment() }),
    ).rejects.toThrow(reason)
  })
})
