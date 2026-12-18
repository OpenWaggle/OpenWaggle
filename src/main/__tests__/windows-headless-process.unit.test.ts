import * as PlatformError from 'effect/PlatformError'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installScriptedSpawner,
  type ScriptedChildOptions,
} from '../test-support/scripted-child-process'

vi.mock('electron', () => ({}))
vi.mock('../env', () => ({ env: {}, getSafeChildEnv: () => ({}) }))

import { launchHeadlessBackgroundProcess } from '../desktop-ui'
import { windowsHeadlessCommandLine } from '../windows-headless-process'
import { WINDOWS_HEADLESS_PROCESS_SCRIPT } from '../windows-headless-process-source'
import { windowsPowerShellHelperInput } from '../windows-powershell-helper'

const launch = {
  command: 'C:\\Program Files\\OpenWaggle\\OpenWaggle.exe',
  args: ['session-host-internal'],
  environment: { PATH: 'C:\\Windows', PROVIDER_API_KEY: 'private-provider-fixture' },
}

let spawner: ReturnType<typeof installScriptedSpawner>
let spawns = 0

function brokenPipe(method: string) {
  return PlatformError.systemError({ _tag: 'Unknown', module: 'Stream', method })
}

function childProcess(options: ScriptedChildOptions = {}) {
  const child = spawner.prepare(options)
  void child.spawned.then(() => {
    spawns += 1
  })
  return { child }
}

describe('Windows headless process launch boundary', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('process', { ...process, platform: 'win32' })
    spawner = installScriptedSpawner()
    spawns = 0
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    spawner.restore()
  })

  it('rejects embedded NUL arguments before any process is started', async () => {
    childProcess()
    await expect(
      launchHeadlessBackgroundProcess({ ...launch, args: ['session-host-internal\0ignored'] }),
    ).rejects.toThrow('NUL')
    expect(spawns).toBe(0)
  })

  it.each([
    { PROVIDER_API_KEY: 'private-provider-fixture\0invalid' },
    { 'PROVIDER\0API_KEY': 'private-provider-fixture' },
  ])('rejects malformed environment without exposing its values', async (environment) => {
    childProcess()
    const pending = launchHeadlessBackgroundProcess({ ...launch, environment })
    await expect(pending).rejects.toThrow('environment must not contain NUL')
    expect(spawns).toBe(0)
  })

  it('isolates the native launch while preserving authorized environment without exposing it in argv or input', async () => {
    const { child } = childProcess()
    const pending = launchHeadlessBackgroundProcess(launch)

    const command = await child.spawned
    expect(command.command).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(command.args).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '-'])
    expect(command.options).toMatchObject({
      windowsHide: true,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      env: launch.environment,
    })
    expect(command.options.extendEnv).toBeUndefined()
    expect(WINDOWS_HEADLESS_PROCESS_SCRIPT).not.toContain('ExecutionPolicy')
    await vi.waitFor(() => expect(child.stdinEnded()).toBe(true))
    expect(child.stdin()).toBe(
      windowsPowerShellHelperInput(WINDOWS_HEADLESS_PROCESS_SCRIPT, {
        command: launch.command,
        commandLine: '"C:\\Program Files\\OpenWaggle\\OpenWaggle.exe" "session-host-internal"',
      }),
    )
    expect(child.stdin()).not.toContain(launch.environment.PROVIDER_API_KEY)
    child.stdout('\u001b[?1h\u001b[?1lOW_HEADLESS_LAUNCHED')
    child.exit(0)

    // The helper exits once the Host started, so the launch cannot follow the Host: its handle
    // never ends, even though the helper process did.
    const launched = await pending
    expect(launched.hasEnded()).toBe(false)
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('does not accept helper spawn or acknowledgement before successful helper exit', async () => {
    const { child } = childProcess()
    let settled = false
    const pending = launchHeadlessBackgroundProcess(launch).then(() => {
      settled = true
    })
    await child.spawned
    child.stdout('OW_HEADLESS_LAUNCHED')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(settled).toBe(false)
    child.exit(0)
    await pending
    expect(settled).toBe(true)
  })

  it.each(['', 'electron.exe', 'C:relative.exe', 'C:\\tools\\launch.cmd'])(
    'rejects invalid executable %j before spawning',
    async (command) => {
      await expect(launchHeadlessBackgroundProcess({ ...launch, command })).rejects.toThrow(
        'absolute .exe',
      )
      expect(spawns).toBe(0)
    },
  )

  it('rejects an oversized quoted command line before spawning', async () => {
    await expect(
      launchHeadlessBackgroundProcess({ ...launch, args: ['x'.repeat(32_766)] }),
    ).rejects.toThrow('command-line limit')
    expect(spawns).toBe(0)
  })

  it('quotes spaces, empty arguments, Unicode, quotes, and backslashes according to Windows CRT parsing', () => {
    expect(
      windowsHeadlessCommandLine(launch.command, [
        '',
        'worker hive',
        '蜂の女王 🐝',
        'say "yes"',
        'C:\\trailing\\',
        'a\\"b',
      ]),
    ).toBe(
      String.raw`"C:\Program Files\OpenWaggle\OpenWaggle.exe" "" "worker hive" "蜂の女王 🐝" "say \"yes\"" "C:\trailing\\" "a\\\"b"`,
    )
  })

  it('reports only controlled Win32 diagnostics, never unrestricted helper stderr', async () => {
    const { child } = childProcess()
    const pending = launchHeadlessBackgroundProcess(launch)
    child.stderr(`unexpected private-provider-fixture\nOW_HEADLESS_ERROR:create-process:2\n`)
    child.exit(1)
    await expect(pending).rejects.toThrow(
      'Windows headless process launch failed at create-process (Win32 code 2).',
    )
  })

  it.each([
    [0, ''],
    [0, 'unexpected'],
    [1, 'OW_HEADLESS_LAUNCHED'],
    [null, 'OW_HEADLESS_LAUNCHED'],
  ])('rejects unconfirmed helper completion %j/%j', async (code, output) => {
    const { child } = childProcess()
    const pending = launchHeadlessBackgroundProcess(launch)
    child.stdout(output)
    if (code === null) child.exit(null, 'SIGTERM')
    else child.exit(code)
    await expect(pending).rejects.toThrow('did not confirm')
  })

  it('propagates a spawn error without an insecure direct-launch fallback', async () => {
    const { child } = childProcess({
      failSpawn: PlatformError.systemError({
        _tag: 'NotFound',
        module: 'ChildProcess',
        method: 'spawn',
      }),
    })
    const pending = launchHeadlessBackgroundProcess(launch)
    await expect(pending).rejects.toThrow('helper could not start')
    expect(spawns).toBe(1)
    // No process started, so there is none to stop.
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('fails and stops only its helper if the input pipe errors', async () => {
    const { child } = childProcess({ failInput: brokenPipe('stdin') })
    const pending = launchHeadlessBackgroundProcess(launch)
    await expect(pending).rejects.toThrow('input could not be delivered')
    expect(child.kill).toHaveBeenCalledOnce()
  })

  it.each(['stdout', 'stderr'] as const)(
    'handles %s pipe errors without an uncaught stream error',
    async (stream) => {
      const { child } = childProcess()
      const pending = launchHeadlessBackgroundProcess(launch)
      await child.spawned
      child.failOutput(stream, brokenPipe(stream))
      await expect(pending).rejects.toThrow('output could not be read')
      expect(child.kill).toHaveBeenCalledOnce()
    },
  )

  it('bounds helper output and ignores subsequent completion after failure', async () => {
    const { child } = childProcess()
    const pending = launchHeadlessBackgroundProcess(launch)
    await child.spawned
    child.stderr(new Uint8Array(64 * 1024 + 1))
    child.exit(0)
    await expect(pending).rejects.toThrow('output limit')
    expect(child.kill).toHaveBeenCalledOnce()
  })

  it('bounds a stuck helper and never kills an authority using a remembered PID', async () => {
    vi.useFakeTimers()
    const { child } = childProcess()
    const pending = launchHeadlessBackgroundProcess(launch)
    const rejection = expect(pending).rejects.toThrow('Timed out')
    await vi.advanceTimersByTimeAsync(20_000)
    await rejection
    expect(child.kill).toHaveBeenCalledOnce()
    expect(spawns).toBe(1)
  })
})
