import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderCliInfo, ProviderCliRuntime } from '../../pi/pi-provider-cli'
import type { OpenedTerminal } from '../../terminal-io/terminal-io'
import { type ProvidersCliDependencies, runProvidersCli } from '../providers-cli'

const PROVIDERS: readonly ProviderCliInfo[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    supportsOAuth: true,
    supportsApiKey: true,
    configured: false,
    source: 'none',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    supportsOAuth: true,
    supportsApiKey: true,
    configured: true,
    source: 'oauth',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    supportsOAuth: false,
    supportsApiKey: true,
    configured: false,
    source: 'none',
  },
]

function makeTerminal(lines: readonly string[]) {
  const input = new PassThrough()
  const output = new PassThrough()
  const queue = [...lines]
  let written = ''
  output.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8')
    written += text
    if (text.endsWith(': ') && queue.length > 0) {
      const next = queue.shift()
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
  return { terminal, outputText: () => written }
}

function createTestDeps(overrides: Partial<ProvidersCliDependencies> = {}) {
  let stdout = ''
  let stderr = ''
  const runtime: ProviderCliRuntime = {
    listProviders: vi.fn(async () => PROVIDERS),
    loginOAuth: vi.fn(async () => undefined),
    loginApiKey: vi.fn(async () => undefined),
    logout: vi.fn(async () => undefined),
  }
  const deps: ProvidersCliDependencies = {
    runtime,
    writeStdout: async (text) => {
      stdout += text
    },
    writeStderr: (text) => {
      stderr += text
    },
    openTerminal: () => null,
    readStdin: async () => '',
    ...overrides,
  }
  return { deps, runtime, stdout: () => stdout, stderr: () => stderr }
}

describe('openwaggle providers CLI (ADR 0095)', () => {
  it('lists providers in human format and in the canonical --json envelope', async () => {
    const { deps, stdout } = createTestDeps()
    expect(await runProvidersCli(['list'], deps)).toBe(0)
    expect(stdout()).toContain('anthropic')
    expect(stdout()).toContain('connected (OAuth)')

    const jsonRun = createTestDeps()
    expect(await runProvidersCli(['list', '--json'], jsonRun.deps)).toBe(0)
    const envelope: unknown = JSON.parse(jsonRun.stdout())
    expect(envelope).toMatchObject({
      schemaVersion: 1,
      type: 'response',
      command: 'providers list',
      result: { providers: PROVIDERS },
    })
  })

  it('saves an API key read from stdin without needing a terminal', async () => {
    const { deps, runtime, stdout } = createTestDeps({
      readStdin: async () => '  sk-ant-test-key  \n',
    })

    expect(await runProvidersCli(['login', 'anthropic', '--api-key-stdin'], deps)).toBe(0)
    expect(runtime.loginApiKey).toHaveBeenCalledWith('anthropic', 'sk-ant-test-key')
    expect(stdout()).toContain('Saved API key for anthropic.')
  })

  it('prints the OAuth URL, device code, and handles manual code prompts headlessly', async () => {
    const fakeTerm = makeTerminal(['auth-code-123'])
    const loginOAuth = vi.fn<ProviderCliRuntime['loginOAuth']>(async (_provider, handlers) => {
      handlers.onAuthUrl('https://auth.example.test/authorize', 'Paste the code after signing in.')
      handlers.onDeviceCode({
        verificationUri: 'https://auth.example.test/device',
        userCode: 'ABCD-1234',
      })
      const code = await handlers.onPrompt({ message: 'Authorization code' })
      expect(code).toBe('auth-code-123')
    })
    const { deps, stdout } = createTestDeps({
      openTerminal: () => fakeTerm.terminal,
      runtime: {
        listProviders: async () => PROVIDERS,
        loginOAuth,
        loginApiKey: async () => undefined,
        logout: async () => undefined,
      },
    })

    expect(await runProvidersCli(['login', 'anthropic', '--method', 'oauth'], deps)).toBe(0)
    expect(fakeTerm.outputText()).toContain('https://auth.example.test/authorize')
    expect(fakeTerm.outputText()).toContain('Enter code: ABCD-1234')
    expect(stdout()).toContain('Signed in to anthropic.')
  })

  it('lets an interactive user pick a provider and method, and logs out cleanly', async () => {
    const fakeTerm = makeTerminal(['3', 'sk-or-secret'])
    const { deps, runtime, stdout } = createTestDeps({
      openTerminal: () => fakeTerm.terminal,
    })

    expect(await runProvidersCli(['login'], deps)).toBe(0)
    expect(runtime.loginApiKey).toHaveBeenCalledWith('openrouter', 'sk-or-secret')
    expect(stdout()).toContain('Saved API key for openrouter.')

    const logoutRun = createTestDeps()
    expect(await runProvidersCli(['logout', 'openai'], logoutRun.deps)).toBe(0)
    expect(logoutRun.runtime.logout).toHaveBeenCalledWith('openai')
  })

  it('returns not_found for an unknown provider and usage when no terminal is available', async () => {
    const unknownRun = createTestDeps()
    expect(await runProvidersCli(['login', 'missing-provider'], unknownRun.deps)).toBe(5)
    expect(unknownRun.stderr()).toContain("Unknown provider 'missing-provider'")

    const headlessRun = createTestDeps()
    expect(await runProvidersCli(['login'], headlessRun.deps)).toBe(2)
    expect(headlessRun.stderr()).toContain('Specify a provider ID')
  })
})
