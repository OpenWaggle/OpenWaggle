import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import { runBoundedShellEnvironmentCommand } from '../desktop-shell-environment-probes'
import { installFakeChildProcessSpawner } from '../test-support/fake-child-process-spawner'

const PROBE_TIMEOUT_MS = 200
const POSIX = process.platform !== 'win32'

let restore: (() => void) | null = null
const helpers: number[] = []

function isRunning(processId: number) {
  try {
    process.kill(processId, 0)
    return true
  } catch {
    return false
  }
}

afterEach(() => {
  restore?.()
  restore = null
  for (const helper of helpers.splice(0)) {
    if (isRunning(helper)) process.kill(helper, 'SIGKILL')
  }
})

function fakeSpawner() {
  const fake = installFakeChildProcessSpawner()
  restore = fake.restore
  return fake.spawned
}

describe('bounded desktop shell environment probes', () => {
  it('starts probes in their own POSIX process group, hidden on Windows', async () => {
    const spawned = fakeSpawner()

    await runBoundedShellEnvironmentCommand({
      probe: 'login-shell',
      command: '/bin/example-shell',
      args: ['-ilc', 'printenv PATH'],
      timeoutMs: PROBE_TIMEOUT_MS,
    })

    expect(spawned).toHaveLength(1)
    expect(spawned[0]?.command).toBe('/bin/example-shell')
    expect(spawned[0]?.args).toEqual(['-ilc', 'printenv PATH'])
    // Unset, the spawner detaches a POSIX child into its own group and kills the group.
    expect(spawned[0]?.options.detached).toBeUndefined()
    expect(spawned[0]?.options).toMatchObject({ windowsHide: true, killSignal: 'SIGKILL' })
  })

  it('starts a probe with the environment it is given, not this process', async () => {
    const spawned = fakeSpawner()

    await runBoundedShellEnvironmentCommand({
      probe: 'login-shell',
      command: '/bin/example-shell',
      args: [],
      timeoutMs: PROBE_TIMEOUT_MS,
      env: { PATH: '/launch/bin', HOME: '/Users/test' },
    })

    expect(spawned[0]?.options.env).toEqual({ PATH: '/launch/bin', HOME: '/Users/test' })
    expect(spawned[0]?.options.extendEnv).toBeUndefined()
  })

  // POSIX only: it runs a real /bin/sh probe.
  it.runIf(POSIX)('settles with what the probe wrote', async () => {
    await expect(
      runBoundedShellEnvironmentCommand({
        probe: 'login-shell',
        command: '/bin/sh',
        args: ['-c', 'printf "%s" "$OPENWAGGLE_PROBE_VALUE"'],
        timeoutMs: 5_000,
        env: { OPENWAGGLE_PROBE_VALUE: '/probe/bin' },
      }),
    ).resolves.toBe('/probe/bin')
  })

  // POSIX only: it runs a real /bin/sh probe.
  it.runIf(POSIX)('settles empty when the probe exits non-zero', async () => {
    await expect(
      runBoundedShellEnvironmentCommand({
        probe: 'login-shell',
        command: '/bin/sh',
        args: ['-c', 'printf partial; exit 3'],
        timeoutMs: 5_000,
      }),
    ).resolves.toBe('')
  })

  // POSIX only: it runs a real /bin/sh probe.
  it.runIf(POSIX)('settles empty when the probe writes more than a mebibyte', async () => {
    await expect(
      runBoundedShellEnvironmentCommand({
        probe: 'login-shell-full',
        command: '/bin/sh',
        args: ['-c', 'yes | head -c 1100000'],
        timeoutMs: 5_000,
      }),
    ).resolves.toBe('')
  })

  // POSIX only: it runs a real /bin/sh probe.
  it.runIf(POSIX)(
    'settles empty at its deadline when an exited parent leaves a descendant holding stdout',
    async () => {
      const started = Date.now()
      await expect(
        runBoundedShellEnvironmentCommand({
          probe: 'login-shell',
          command: '/bin/sh',
          args: ['-c', 'sleep 30 & printf early'],
          timeoutMs: PROBE_TIMEOUT_MS,
        }),
      ).resolves.toBe('')
      // The process group was killed, not waited for.
      expect(Date.now() - started).toBeLessThan(5_000)
    },
  )

  // POSIX only: it runs a real /bin/sh probe whose rc-file-like helper detaches from its stdout.
  it.runIf(POSIX)('leaves a helper the probe started running once the probe succeeds', async () => {
    const output = await runBoundedShellEnvironmentCommand({
      probe: 'login-shell',
      command: '/bin/sh',
      args: ['-c', 'sleep 30 >/dev/null 2>&1 & printf "%s" "$!"'],
      timeoutMs: 5_000,
    })
    const helper = Number(output)
    helpers.push(helper)

    await new Promise((settle) => setTimeout(settle, 100))
    expect(isRunning(helper)).toBe(true)
  })

  // POSIX only: it runs a real /bin/sh probe.
  it.runIf(POSIX)('kills what the probe started when it misses its deadline', async () => {
    let helper = 0
    const pidFile = `${tmpdir()}/ow-probe-helper-${process.pid}-${Date.now()}`
    try {
      await runBoundedShellEnvironmentCommand({
        probe: 'login-shell',
        command: '/bin/sh',
        args: ['-c', `sleep 30 >/dev/null 2>&1 & echo $! > "${pidFile}"; sleep 30`],
        timeoutMs: PROBE_TIMEOUT_MS,
      })
      helper = Number(readFileSync(pidFile, 'utf8'))
      helpers.push(helper)
    } finally {
      rmSync(pidFile, { force: true })
    }

    await new Promise((settle) => setTimeout(settle, 100))
    expect(isRunning(helper)).toBe(false)
  })

  it('settles empty when the command cannot start', async () => {
    await expect(
      runBoundedShellEnvironmentCommand({
        probe: 'login-shell',
        command: '/nonexistent/openwaggle-probe-shell',
        args: [],
        timeoutMs: 5_000,
      }),
    ).resolves.toBe('')
  })
})
