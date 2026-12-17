import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installScriptedSpawner } from '../../test-support/scripted-child-process'
import {
  secureWindowsUserOnly,
  WindowsUserOnlySecurityTimeoutError,
  windowsUserOnlySecurityCommandForTests,
} from '../windows-user-only-security'

vi.mock('../../env', () => ({ getWindowsSecurityChildEnv: () => ({ SystemRoot: 'C:\\Windows' }) }))

let spawner: ReturnType<typeof installScriptedSpawner>

describe('Windows user-only security helper', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    spawner = installScriptedSpawner()
  })
  afterEach(() => {
    vi.useRealTimers()
    spawner.restore()
  })

  it('retains the exact helper stage when the existing 20-second budget expires', async () => {
    const child = spawner.prepare()
    const result = secureWindowsUserOnly([{ kind: 'pipe', path: '\\\\.\\pipe\\owned' }])
    const outcome = result.catch((error: unknown) => error)
    await child.spawned
    child.stderr('OW_SECURITY_STAGE:compile\nOW_SECURITY_STA')
    child.stderr('GE:pipe-readback\n')

    await vi.advanceTimersByTimeAsync(19_999)
    expect(child.kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(await outcome).toMatchObject({
      stage: 'pipe-readback',
      exitCode: null,
      signalCode: null,
    })
    expect(child.kill).toHaveBeenCalledTimes(1)
  })

  it('bounds timeout evidence and preserves command-resolution versus compile failures', () => {
    const failure = new WindowsUserOnlySecurityTimeoutError(
      'resolve-compiler-command',
      1,
      null,
      `${'old-output'.repeat(1_000)}latest compiler error`,
    )

    expect(failure.message).toContain('Last stage: resolve-compiler-command.')
    expect(failure.message).toContain('Exit code: 1; signal: null.')
    expect(failure.message).toContain('latest compiler error')
    expect(failure.message.length).toBeLessThan(4_300)
  })

  it('closes input and admits only the verified SID after a successful helper exit', async () => {
    const child = spawner.prepare()
    const result = secureWindowsUserOnly([{ kind: 'directory', path: 'C:\\User data\\é' }])
    const command = await child.spawned
    expect(command.command).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(command.args).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '-'])
    expect(command.options).toMatchObject({
      env: { SystemRoot: 'C:\\Windows' },
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      windowsHide: true,
    })
    expect(command.options.extendEnv).toBeUndefined()
    child.stdout('\u001b[?1h\u001b[?1lS-1-5-21-1234\r\n')
    child.exit(0)

    await expect(result).resolves.toEqual({ userSid: 'S-1-5-21-1234' })
    expect(child.stdinEnded()).toBe(true)
    expect(child.kill).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('fails closed when helper output exceeds the existing 64-KiB bound', async () => {
    const child = spawner.prepare()
    const result = secureWindowsUserOnly([{ kind: 'pipe', path: '\\\\.\\pipe\\owned' }])
    const rejected = expect(result).rejects.toThrow('exceeded its output limit')
    await child.spawned
    child.stderr('x'.repeat(64 * 1024 + 1))
    child.stdout('S-1-5-21-1234')

    await rejected
    expect(child.kill).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps its script and targets off the command line and delivers them as one stdin line', async () => {
    const child = spawner.prepare()
    const result = secureWindowsUserOnly([
      { kind: 'directory', path: 'C:\\Users\\Jürgen\\AppData' },
    ]).catch(() => undefined)

    const { args: argumentsList } = await child.spawned
    expect(argumentsList).not.toContain('-EncodedCommand')
    expect(argumentsList).not.toContain('-ExecutionPolicy')
    expect(JSON.stringify(argumentsList)).not.toContain('AppData')
    await vi.waitFor(() => expect(child.stdinEnded()).toBe(true))
    const text = child.stdin()
    expect(text.endsWith('\n')).toBe(true)
    expect(text.trimEnd()).not.toContain('\n')
    expect(text).toContain('J\\u00fcrgen')
    expect(text).toContain("'param([string]$RequestJson)'")
    child.exit(1)
    await result
  })

  it('names the last stage, exit code and signal when the helper is stopped', async () => {
    const child = spawner.prepare()
    const result = secureWindowsUserOnly([{ kind: 'pipe', path: '\\\\.\\pipe\\owned' }])
    child.stderr('OW_SECURITY_STAGE:compile\n')
    child.exit(null, 'SIGTERM')

    await expect(result).rejects.toMatchObject({
      name: 'WindowsUserOnlySecurityError',
      stage: 'compile',
      exitCode: null,
      signalCode: 'SIGTERM',
    })
  })

  it('requires a successful exit and a verified SID even after all stages are reported', async () => {
    const child = spawner.prepare()
    const result = secureWindowsUserOnly([{ kind: 'pipe', path: '\\\\.\\pipe\\owned' }])
    const rejected = expect(result).rejects.toThrow(
      'Windows user-only security verification failed',
    )
    child.stderr('OW_SECURITY_STAGE:complete\n')
    child.stdout('S-1-5-21-1234')
    child.exit(1)
    await rejected
  })

  it('uses handle-based pipe security with metadata-only rights and closes the handle', () => {
    const { script } = windowsUserOnlySecurityCommandForTests()
    expect(script.indexOf("Write-SecurityStage 'resolve-compiler-command'")).toBeLessThan(
      script.indexOf("Write-SecurityStage 'compile'"),
    )
    expect(script).not.toContain('SetNamedSecurityInfo')
    expect(script).not.toContain('GetNamedSecurityInfo')
    expect(script).toContain('READ_CONTROL | WRITE_DAC | WRITE_OWNER')
    expect(script).toContain('using (SafeFileHandle pipe = CreateFile(')
    expect(script).toContain('SetSecurityInfo(')
    expect(script).toContain('GetSecurityInfo(')
    expect(script).toContain('descriptor.ControlFlags & ControlFlags.DiscretionaryAclProtected')
    expect(script).toContain('acl.Count != 1')
    expect(script).toContain('!expectedUser.Equals(ace.SecurityIdentifier)')
  })

  it('sets and verifies the explicit Windows pipe full-control mask instead of a generic bit', () => {
    const { script } = windowsUserOnlySecurityCommandForTests()
    // System.IO.Pipes.PipeAccessRights.FullControl = 2032031, not GENERIC_ALL.
    expect(script).toContain('private const int PIPE_FULL_CONTROL = 0x001F019F;')
    expect(script).toContain('PIPE_FULL_CONTROL.ToString("x")')
    expect(script).toContain('ace.AccessMask != PIPE_FULL_CONTROL')
    expect(script).not.toContain('ace.AccessMask != GENERIC_ALL')
    expect(script).toContain('VerifyDescriptor(new RawSecurityDescriptor(binary, 0), expectedUser)')
  })

  it('imports the Utility module first and compiles the pipe helper only for a batch with a pipe', () => {
    const { script } = windowsUserOnlySecurityCommandForTests()
    // The module-qualified lookup imports the Utility module before ConvertFrom-Json needs it.
    const resolve = script.indexOf("Get-Command -Name 'Microsoft.PowerShell.Utility\\Add-Type'")
    const readInput = script.indexOf("Write-SecurityStage 'read-input'")
    expect(resolve).toBeGreaterThan(-1)
    expect(readInput).toBeGreaterThan(resolve)
    const pipeCheck = script.indexOf('if ($pipeTargets -gt 0) {')
    const compile = script.indexOf('& $compiler -TypeDefinition $source -Language CSharp')
    expect(readInput).toBeGreaterThan(-1)
    expect(pipeCheck).toBeGreaterThan(readInput)
    expect(compile).toBeGreaterThan(pipeCheck)
    expect(script.match(/Add-Type/gu)).toHaveLength(1)
    expect(script).toContain("if ($target.kind -eq 'pipe') { $pipeTargets += 1 }")
  })
})
