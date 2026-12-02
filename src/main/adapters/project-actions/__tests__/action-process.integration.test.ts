import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { CHILD_SCRIPT } from '../../../test-support/script-fixtures'
import { type ActionProcess, createActionProcessRunner } from '../action-process'

let root: string
const live: ActionProcess[] = []
const powerShell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh'
const powerShellAvailable =
  spawnSync(powerShell, ['-NoLogo', '-NonInteractive', '-Command', '$null']).status === 0
const failedNative = process.platform === 'win32' ? '& cmd.exe /c exit 7' : '& /usr/bin/false'
const nativeExitSeven =
  process.platform === 'win32' ? '& cmd.exe /c exit 7' : "& /bin/sh -c 'exit 7'"
const dynamicNativeExitSeven =
  process.platform === 'win32'
    ? "$exe = 'cmd.exe'; & $exe /c exit 7"
    : "$exe = '/bin/sh'; & $exe -c 'exit 7'"
const indexedNativeExitSeven =
  process.platform === 'win32'
    ? "$commands = @('cmd.exe'); & $commands[0] /c exit 7"
    : "$commands = @('/bin/sh'); & $commands[0] -c 'exit 7'"
const memberNativeExitSeven =
  process.platform === 'win32'
    ? "$commands = [pscustomobject]@{ main = 'cmd.exe' }; & $commands.main /c exit 7"
    : "$commands = [pscustomobject]@{ main = '/bin/sh' }; & $commands.main -c 'exit 7'"
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openwaggle-action-process-'))
})
afterEach(async () => {
  for (const process of live.splice(0)) await process.stop()
  await rm(root, { recursive: true, force: true })
})

it('runs a finite command through an owned PTY and retains its actual exit code and output', async () => {
  const runner = createActionProcessRunner('test')
  let output = ''
  const child = await runner.start({
    invocation: {
      type: 'executable',
      executable: process.execPath,
      args: [CHILD_SCRIPT.print, 'action evidence\n', '7'],
      cwd: root,
    },
    environment: {},
    onOutput: (chunk) => {
      output += chunk
    },
  })
  live.push(child)
  expect(await child.closed).toEqual({ exitCode: 7 })
  expect(output).toContain('action evidence')
})

it.skipIf(!powerShellAvailable)(
  'treats a handled earlier native failure as a successful PowerShell action',
  async () => {
    const runner = createActionProcessRunner('test')
    let output = ''
    const child = await runner.start({
      invocation: {
        type: 'command',
        command: `${failedNative}; Write-Output "handled"`,
        cwd: root,
      },
      environment: { SHELL: powerShell },
      onOutput: (chunk) => {
        output += chunk
      },
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 0 })
    expect(output).toContain('handled')
  },
)

it.skipIf(!powerShellAvailable)('retains a final native PowerShell exit code', async () => {
  const runner = createActionProcessRunner('test')
  const child = await runner.start({
    invocation: { type: 'command', command: nativeExitSeven, cwd: root },
    environment: { SHELL: powerShell },
    onOutput: () => {},
  })
  live.push(child)
  expect(await child.closed).toEqual({ exitCode: 7 })
})

it.skipIf(!powerShellAvailable)(
  'retains a dynamically invoked native PowerShell exit code',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: { type: 'command', command: dynamicNativeExitSeven, cwd: root },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 7 })
  },
)

it.skipIf(!powerShellAvailable)(
  'retains an indexed dynamic native PowerShell exit code',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: { type: 'command', command: indexedNativeExitSeven, cwd: root },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 7 })
  },
)

it.skipIf(!powerShellAvailable)(
  'retains an indexed native PowerShell exit code when the index is a variable',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: {
        type: 'command',
        command: `$index = 0; ${indexedNativeExitSeven.replace('$commands[0]', '$commands[$index]')}`,
        cwd: root,
      },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 7 })
  },
)

it.skipIf(!powerShellAvailable)(
  'retains a member-selected native PowerShell exit code',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: { type: 'command', command: memberNativeExitSeven, cwd: root },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 7 })
  },
)

it.skipIf(!powerShellAvailable)(
  'uses exit code one for a final PowerShell cmdlet failure',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: { type: 'command', command: "Write-Error 'failed'", cwd: root },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 1 })
  },
)

it.skipIf(!powerShellAvailable)(
  'does not reuse an earlier native exit code for a final PowerShell cmdlet failure',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: {
        type: 'command',
        command: `${nativeExitSeven}; Write-Error 'failed'`,
        cwd: root,
      },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 1 })
  },
)

it.skipIf(!powerShellAvailable)(
  'does not reuse an earlier native exit code for a dynamically invoked cmdlet',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: {
        type: 'command',
        command: `${nativeExitSeven}; $cmdlet = 'Write-Error'; & $cmdlet 'failed'`,
        cwd: root,
      },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 1 })
  },
)

it.skipIf(!powerShellAvailable)(
  'does not reuse an earlier native exit code for an indexed dynamic cmdlet',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: {
        type: 'command',
        command: `${nativeExitSeven}; $commands = @('Write-Error'); & $commands[0] 'failed'`,
        cwd: root,
      },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 1 })
  },
)

it.skipIf(!powerShellAvailable)(
  'does not reuse an earlier native exit code for a member-selected cmdlet',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: {
        type: 'command',
        command: `${nativeExitSeven}; $commands = [pscustomobject]@{ main = 'Write-Error' }; & $commands.main 'failed'`,
        cwd: root,
      },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 1 })
  },
)

it.skipIf(!powerShellAvailable)(
  'retains a final native exit code after an earlier PowerShell cmdlet failure',
  async () => {
    const runner = createActionProcessRunner('test')
    const child = await runner.start({
      invocation: {
        type: 'command',
        command: `Write-Error 'failed'\n${nativeExitSeven}`,
        cwd: root,
      },
      environment: { SHELL: powerShell },
      onOutput: () => {},
    })
    live.push(child)
    expect(await child.closed).toEqual({ exitCode: 7 })
  },
)

it('stops the same owned service process and waits for its process tree to exit', async () => {
  const runner = createActionProcessRunner('test')
  const ready = Promise.withResolvers<void>()
  let output = ''
  const child = await runner.start({
    invocation: {
      type: 'executable',
      executable: process.execPath,
      args: [CHILD_SCRIPT.stayAlive, 'ready'],
      cwd: root,
    },
    environment: {},
    onOutput: (chunk) => {
      output += chunk
      if (output.includes('ready')) ready.resolve()
    },
  })
  live.push(child)
  await ready.promise
  expect(() => process.kill(child.pid, 0)).not.toThrow()
  await child.stop()
  await child.closed
  expect(() => process.kill(child.pid, 0)).toThrow()
})

it('diagnoses a missing runner before launching a replacement', async () => {
  const runner = createActionProcessRunner('test')
  await expect(
    runner.validate(
      { type: 'executable', executable: 'openwaggle-nonexistent-test-runner', args: [], cwd: root },
      {},
    ),
  ).rejects.toThrow('Runner unavailable')
})
