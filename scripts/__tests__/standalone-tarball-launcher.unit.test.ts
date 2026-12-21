import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../src/main/application-cli-arguments'
import { CLI_BOOT_FILE_NAME } from '../../src/main/host-main-file'
import {
  describeExit,
  exposeGcProblem,
  hasExited,
  SMOKE_CLI_BOOT_PATH_SUFFIX,
  SMOKE_EXPOSE_GC_OPTION,
  waitForExit,
} from '../standalone-tarball-launcher'
import { standaloneHostLauncherScript } from '../standalone-host-layout'

describe('standalone tarball smoke child exits', () => {
  it('sees a child that a signal already ended instead of waiting out its deadline', async () => {
    const child = spawn('/bin/sh', ['-c', 'kill -TERM $$'], { stdio: 'ignore' })
    await once(child, 'exit')
    // A signal leaves exitCode null: only signalCode says the child is gone.
    expect(child.exitCode).toBeNull()
    expect(hasExited(child)).toBe(true)

    const started = Date.now()
    const exit = await waitForExit(child, 60_000)
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(exit).toEqual({ exitCode: null, signal: 'SIGTERM' })
    expect(describeExit(exit)).toBe('signal SIGTERM')
  })

  it('waits for a running child and reports its code', async () => {
    const child = spawn('/bin/sh', ['-c', 'sleep 0.05; exit 3'], { stdio: 'ignore' })
    expect(hasExited(child)).toBe(false)
    const exit = await waitForExit(child, 10_000)
    expect(exit).toEqual({ exitCode: 3, signal: null })
    expect(describeExit(exit)).toBe('code 3')
  })

  it('rejects when a child outlives the deadline', async () => {
    const child = spawn('/bin/sh', ['-c', 'sleep 5'], { stdio: 'ignore' })
    try {
      await expect(waitForExit(child, 50)).rejects.toThrow(/did not exit within 50 ms/u)
    } finally {
      child.kill('SIGKILL')
      await once(child, 'exit')
    }
  })
})

describe('standalone tarball smoke --expose-gc proof', () => {
  const boot = '/opt/openwaggle-host-1.0.0-linux-x64/app/out/main/cli-boot.js'
  const node = '/opt/openwaggle-host-1.0.0-linux-x64/node/bin/node'

  it('accepts the Host only when Node got --expose-gc before its boot script', () => {
    expect(exposeGcProblem([node, '--expose-gc', boot, 'host', 'run'])).toBeUndefined()
    expect(exposeGcProblem([node, boot, 'host', 'run'])).toMatch(/without --expose-gc/u)
    // After the script it is the CLI's argument, not Node's flag.
    expect(exposeGcProblem([node, boot, '--expose-gc', 'host', 'run'])).toMatch(
      /without --expose-gc/u,
    )
    expect(exposeGcProblem([node, '--expose-gc', '/elsewhere/main.js'])).toMatch(
      /does not run \/app\/out\/main\/cli-boot\.js/u,
    )
  })

  it("names the launcher's own flag and boot script, and the launcher passes both", () => {
    expect(SMOKE_EXPOSE_GC_OPTION).toBe(HOST_NODE_EXPOSE_GC_OPTION)
    expect(SMOKE_CLI_BOOT_PATH_SUFFIX).toBe(`/app/out/main/${CLI_BOOT_FILE_NAME}`)
    const execLine = standaloneHostLauncherScript()
      .split('\n')
      .find((line) => line.startsWith('exec '))
    expect(execLine).toContain(
      `${HOST_NODE_EXPOSE_GC_OPTION} "$ROOT_DIR${SMOKE_CLI_BOOT_PATH_SUFFIX}"`,
    )
  })
})
