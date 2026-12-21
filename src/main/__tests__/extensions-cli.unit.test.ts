import type { ExtensionInstallScope, InstalledExtensionView } from '@shared/types/extension-install'
import type { HostUiExtensionInstallChannel } from '@shared/types/host-ui-revision-39'
import type { IpcInvokeArgs, IpcInvokeReturn } from '@shared/types/ipc'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { type ExtensionsCliHost, runExtensionsCli } from '../extensions-cli'

type Handlers = {
  readonly [C in HostUiExtensionInstallChannel]?: (input: IpcInvokeArgs<C>[0]) => IpcInvokeReturn<C>
}

const WORKING_DIRECTORY = '/work/project'
const GLOBAL: ExtensionInstallScope = { kind: 'global' }

function extension(overrides: Partial<InstalledExtensionView> = {}) {
  const view: InstalledExtensionView = {
    id: 'memory-vault',
    name: 'Memory vault',
    version: '1.2.0',
    scope: GLOBAL,
    packagePath: '/data/extensions/memory-vault',
    source: { kind: 'npm', source: 'npm:@openwaggle/memory-vault@1.2.0', pinned: true },
    repository: 'https://github.com/openwaggle/memory-vault',
    enabled: true,
    ...overrides,
  }
  return view
}

async function run(args: readonly string[], handlers: Handlers) {
  const calls: { readonly channel: string; readonly input: unknown }[] = []
  const logs: string[] = []
  const errors: string[] = []
  const host: ExtensionsCliHost = {
    invoke: async (channel, ...args) => {
      calls.push({ channel, input: args[0] })
      // Each handler answers its own channel; the map loses that link when indexed by a generic.
      const handler: ((input: unknown) => unknown) | undefined = fromAny(handlers[channel])
      if (!handler) throw new Error(`Unexpected Host call ${channel}.`)
      return fromAny(handler(args[0]))
    },
  }
  const exitCode = await runExtensionsCli(args, {
    host,
    log: (text) => logs.push(text),
    error: (text) => errors.push(text),
    workingDirectory: WORKING_DIRECTORY,
  })
  return { exitCode, calls, logs: logs.join('\n'), errors: errors.join('\n') }
}

describe('openwaggle extensions install', () => {
  it('installs globally with no question and says it is on', async () => {
    const result = await run(['install', 'npm:@openwaggle/memory-vault@1.2.0'], {
      'extensions:install': () => ({
        extension: extension(),
        replaced: false,
        replacedVersion: null,
      }),
    })

    expect(result.exitCode).toBe(0)
    expect(result.calls).toEqual([
      {
        channel: 'extensions:install',
        input: {
          source: 'npm:@openwaggle/memory-vault@1.2.0',
          scope: GLOBAL,
          workingDirectory: WORKING_DIRECTORY,
        },
      },
    ])
    expect(result.logs).toBe(
      'Installed memory-vault 1.2.0 (global) from npm:@openwaggle/memory-vault@1.2.0 (pinned). It is on.',
    )
  })

  it('installs a folder into the current project with --project and answers in JSON', async () => {
    const scope: ExtensionInstallScope = { kind: 'project', projectPath: WORKING_DIRECTORY }
    const installed = {
      extension: extension({
        scope,
        packagePath: '/dev/vault',
        source: { kind: 'folder', source: '/dev/vault', pinned: false },
      }),
      replaced: true,
      replacedVersion: '1.0.0',
    }
    const result = await run(['install', '../vault', '--project', '--json'], {
      'extensions:install': () => installed,
    })

    expect(result.exitCode).toBe(0)
    expect(result.calls[0]?.input).toEqual({
      source: '../vault',
      scope,
      workingDirectory: WORKING_DIRECTORY,
    })
    expect(JSON.parse(result.logs)).toEqual({
      schemaVersion: 1,
      type: 'response',
      command: 'extensions install',
      result: installed,
    })
  })

  it('reports a refused source as an error with exit 1', async () => {
    const result = await run(['install', '/tmp/broken.zip'], {
      'extensions:install': () => {
        throw new Error(
          '/tmp/broken.zip has an invalid openwaggle.extension.json: Invalid manifest JSON',
        )
      },
    })

    expect(result.exitCode).toBe(1)
    expect(result.errors).toContain('/tmp/broken.zip has an invalid openwaggle.extension.json')
  })

  it('refuses a missing source or an unknown option as usage, exit 2, without the Host', async () => {
    for (const args of [
      ['install'],
      ['install', 'a', 'b'],
      ['install', 'x', '--force'],
      ['nope'],
    ]) {
      const result = await run(args, {})
      expect(result.exitCode).toBe(2)
      expect(result.calls).toEqual([])
    }
  })
})

describe('openwaggle extensions list, update and remove', () => {
  it('lists id, version, scope, on or off, source and repository', async () => {
    const result = await run(['list'], {
      'extensions:list-installed': () => ({
        scope: GLOBAL,
        extensions: [
          extension(),
          extension({
            id: 'dev-tool',
            version: '0.1.0',
            enabled: false,
            source: { kind: 'folder', source: '/dev/tool', pinned: false },
            repository: null,
          }),
          extension({ id: 'hand', version: null, source: null, repository: null }),
        ],
      }),
    })

    expect(result.exitCode).toBe(0)
    expect(result.logs).toBe(
      [
        'memory-vault  1.2.0  global  on   npm:@openwaggle/memory-vault@1.2.0 (pinned)  https://github.com/openwaggle/memory-vault',
        'dev-tool      0.1.0  global  off  folder /dev/tool                             -',
        'hand          -      global  on   placed by hand                               -',
      ].join('\n'),
    )
  })

  it('carries each repository in the --json list', async () => {
    const result = await run(['list', '--json'], {
      'extensions:list-installed': () => ({
        scope: GLOBAL,
        extensions: [extension(), extension({ id: 'hand', source: null, repository: null })],
      }),
    })

    expect(result.exitCode).toBe(0)
    const parsed: unknown = JSON.parse(result.logs)
    expect(parsed).toMatchObject({
      result: {
        extensions: [
          { id: 'memory-vault', repository: 'https://github.com/openwaggle/memory-vault' },
          { id: 'hand', repository: null },
        ],
      },
    })
  })

  it('updates every recorded install of the project and fails when one failed', async () => {
    const scope: ExtensionInstallScope = { kind: 'project', projectPath: WORKING_DIRECTORY }
    const source = { kind: 'npm', source: 'npm:tool', pinned: false } as const
    const result = await run(['update', '-l'], {
      'extensions:update': () => ({
        scope,
        extensions: [
          { id: 'a', status: 'updated', fromVersion: '1.0.0', toVersion: '1.1.0', source },
          { id: 'b', status: 'pinned', fromVersion: '2.0.0', toVersion: '2.0.0', source },
          {
            id: 'c',
            status: 'failed',
            fromVersion: null,
            toVersion: null,
            source,
            message: 'npm install failed',
          },
        ],
      }),
    })

    expect(result.calls).toEqual([{ channel: 'extensions:update', input: { scope } }])
    expect(result.exitCode).toBe(1)
    expect(result.logs).toBe(
      [
        'a: updated 1.0.0 -> 1.1.0',
        'b: pinned to npm:tool; install another version to change it',
        'c: failed: npm install failed',
      ].join('\n'),
    )
  })

  it('updates one extension by id, and refuses one that is not installed as not found', async () => {
    const listed = { scope: GLOBAL, extensions: [extension()] }
    const updated = await run(['update', 'memory-vault'], {
      'extensions:list-installed': () => listed,
      'extensions:update': () => ({ scope: GLOBAL, extensions: [] }),
    })
    expect(updated.exitCode).toBe(0)
    expect(updated.calls.at(-1)).toEqual({
      channel: 'extensions:update',
      input: { scope: GLOBAL, extensionId: 'memory-vault' },
    })

    const missing = await run(['update', 'other'], {
      'extensions:list-installed': () => listed,
    })
    expect(missing.exitCode).toBe(5)
    expect(missing.errors).toContain('No extension other is installed for every project.')
  })

  it('removes a folder install by unlinking it and says the folder stays', async () => {
    const result = await run(['remove', 'dev-tool'], {
      'extensions:list-installed': () => ({
        scope: GLOBAL,
        extensions: [extension({ id: 'dev-tool' })],
      }),
      'extensions:uninstall': () => ({
        id: 'dev-tool',
        scope: GLOBAL,
        removal: 'unlinked',
        packagePath: '/dev/tool',
      }),
    })

    expect(result.exitCode).toBe(0)
    expect(result.calls.at(-1)).toEqual({
      channel: 'extensions:uninstall',
      input: { scope: GLOBAL, extensionId: 'dev-tool' },
    })
    expect(result.logs).toBe('Unlinked dev-tool (global); its folder /dev/tool stays.')
  })

  it('prints its usage for help', async () => {
    for (const args of [[], ['help'], ['install', '--help']]) {
      const result = await run(args, {})
      expect(result.exitCode).toBe(0)
      expect(result.logs).toContain('openwaggle extensions install <source> [--project] [--json]')
      expect(result.logs).toContain('runs code on your computer with your permissions')
    }
  })
})
