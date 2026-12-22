import { PassThrough } from 'node:stream'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import type { OpenedTerminal } from '../../terminal-io/terminal-io'
import type { ProviderCliInfo } from '../../pi/pi-provider-cli'
import { runSetupCli, type SetupCliDependencies } from '../setup-cli'
import { createFakeServerSystem } from './server-cli.test-support'

function makeSetupDeps(input: {
  readonly system: ReturnType<typeof createFakeServerSystem>['system']
  readonly providers?: readonly ProviderCliInfo[]
  readonly hostRunning?: boolean
}) {
  let stdout = ''
  let stderr = ''
  const deps: SetupCliDependencies = {
    system: Effect.succeed(input.system),
    providers: {
      runtime: {
        listProviders: vi.fn(async () => input.providers ?? []),
        loginOAuth: vi.fn(async () => undefined),
        loginApiKey: vi.fn(async () => undefined),
        logout: vi.fn(async () => undefined),
      },
      writeStdout: async (text) => {
        stdout += text
      },
      writeStderr: (text) => {
        stderr += text
      },
      openTerminal: () => null,
      readStdin: async () => '',
    },
    probeHost: vi.fn(async () =>
      input.hostRunning === false
        ? { state: 'not-running' as const }
        : { state: 'running' as const, hostInstanceId: 'host-1' },
    ),
    startAndProbeHost: vi.fn(async () =>
      input.hostRunning === false
        ? { state: 'failed' as const, detail: 'socket missing' }
        : { state: 'running' as const, hostInstanceId: 'host-2' },
    ),
    wait: async () => undefined,
    openTerminal: () => null,
    writeStdout: async (text) => {
      stdout += text
    },
    writeStderr: (text) => {
      stderr += text
    },
  }
  return { deps, stdout: () => stdout, stderr: () => stderr }
}

describe('openwaggle setup CLI (ADR 0095)', () => {
  it('installs the systemd user service, reports lingering, and verifies the Host answers', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
      onExec: (command, args) => {
        if (command === 'loginctl' && args[0] === 'show-user') {
          return { exitCode: 0, stdout: 'no\n', stderr: '' }
        }
        if (command === 'sudo') {
          return { exitCode: 1, stdout: '', stderr: 'password required' }
        }
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })
    const { deps, stdout } = makeSetupDeps({ system: fake.system })

    const code = await runSetupCli(['--yes'], deps)

    expect(code).toBe(0)
    expect(stdout()).toContain('Installed and started openwaggle-host.service')
    expect(stdout()).toContain('sudo loginctl enable-linger ada')
    expect(stdout()).toContain('Session Host is running and answering.')
    expect(fake.files.has('/home/ada/.config/systemd/user/openwaggle-host.service')).toBe(true)
  })

  it('points the boot service at the desktop app when installed (one Host per account)', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage': {
          content: 'appimage',
          executable: true,
        },
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
    })
    const { deps, stdout } = makeSetupDeps({ system: fake.system })

    const code = await runSetupCli(['--json'], deps)

    expect(code).toBe(0)
    expect(JSON.parse(stdout())).toMatchObject({
      command: 'setup',
      result: {
        hostTarget: 'desktop-app',
        service: 'installed',
        host: { state: 'running', hostInstanceId: 'host-1' },
      },
    })
    expect(fake.files.has('/home/ada/.local/lib/openwaggle/desktop-host-service.sh')).toBe(true)
  })

  it('prints a clear manual-run command when systemd is unavailable', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
    })
    const { deps, stdout } = makeSetupDeps({ system: fake.system })

    const code = await runSetupCli(['--yes'], deps)

    expect(code).toBe(0)
    expect(stdout()).toContain('systemd user services are not available')
    expect(stdout()).toContain('openwaggle host run')
  })

  it('skips service setup with --no-service and reports non-Linux platforms clearly', async () => {
    const linuxFake = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
    })
    const noServiceRun = makeSetupDeps({ system: linuxFake.system })
    expect(await runSetupCli(['--yes', '--no-service', '--json'], noServiceRun.deps)).toBe(0)
    expect(JSON.parse(noServiceRun.stdout())).toMatchObject({
      result: { service: 'skipped', linger: 'skipped' },
    })

    const macFake = createFakeServerSystem({ platform: 'darwin' })
    const macRun = makeSetupDeps({ system: macFake.system })
    expect(await runSetupCli(['--yes'], macRun.deps)).toBe(0)
    expect(macRun.stdout()).toContain('Background start in Settings')
  })

  it('catches provider sign-in errors and still runs the Host health check', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
    })
    const input = new PassThrough()
    const output = new PassThrough()
    const answers = ['y', '1']
    output.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      if ((text.endsWith('? ') || text.endsWith('] ') || text.endsWith(': ')) && answers.length) {
        const next = answers.shift()
        if (next !== undefined) setImmediate(() => input.write(`${next}\n`))
      }
    })
    const terminal: OpenedTerminal = {
      input,
      output,
      close: () => {
        input.destroy()
        output.destroy()
      },
    }
    const { deps: baseDeps, stdout } = makeSetupDeps({
      system: fake.system,
      providers: [
        {
          id: 'openai-codex',
          name: 'OpenAI Codex',
          configured: false,
          source: 'none',
          supportsOAuth: true,
          supportsApiKey: false,
        },
      ],
    })
    const deps: SetupCliDependencies = {
      ...baseDeps,
      openTerminal: () => terminal,
      providers: {
        ...baseDeps.providers,
        openTerminal: () => terminal,
        runtime: {
          ...baseDeps.providers.runtime,
          loginOAuth: async () => {
            throw new Error('network unreachable')
          },
        },
      },
    }

    const code = await runSetupCli(['--no-service'], deps)
    expect(code).toBe(0)
    expect(stdout()).toContain('Provider sign-in failed (network unreachable)')
    expect(stdout()).toContain('Session Host is running')
  })
})
