import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  defineExtensionManifest,
  defineMemoryProvider,
  type ExtensionMainActivate,
  type ExtensionMainRuntimeContext,
  type ExtensionMemoryNotifierSdk,
  type ExtensionMemorySdk,
  type MemoryProviderDefinition,
  type MemoryProviderWriteNote,
} from '../index.js'
import {
  createExtensionBrokerSdk,
  createExtensionMainBrokerSdkFromInvoke,
  runMemoryProviderContractTests,
  type ExtensionBrokerTransport,
} from '../testing.js'
import { validateExtensionManifest } from '../validation.js'
import {
  createInMemoryReadOnlyProvider,
  createInMemoryReadWriteProvider,
} from './memory-provider-fixtures.js'

function isWritable(provider: MemoryProviderDefinition) {
  if (provider.readOnly) {
    return false
  }
  expectTypeOf(provider.save).toBeFunction()
  expectTypeOf(provider.delete).toBeFunction()
  return true
}

describe('defineMemoryProvider and manifest memoryProviders', () => {
  it('preserves read-only and read-write discrimination with contextual typing', () => {
    const readOnly = createInMemoryReadOnlyProvider()
    const readWrite = createInMemoryReadWriteProvider({
      scopes: ['personal', 'project'],
      includeListBySourceSession: true,
    })

    expect(readOnly.readOnly).toBe(true)
    expectTypeOf(readOnly.readOnly).toEqualTypeOf<true>()
    expectTypeOf(readOnly).toExtend<MemoryProviderDefinition>()
    expectTypeOf(readWrite).toExtend<MemoryProviderDefinition>()
    expect(isWritable(readOnly)).toBe(false)
    expect(isWritable(readWrite)).toBe(true)
  })

  it('validates contributions.memoryProviders in openwaggle.extension.json', () => {
    const manifest = defineExtensionManifest({
      manifestVersion: 1,
      id: 'obsidian-memory',
      name: 'Obsidian Memory',
      version: '0.1.0',
      category: 'memory',
      sdk: { openwaggle: '>=0.1.0 <0.2.0' },
      sourceFiles: ['src/main.ts'],
      builtArtifacts: ['dist/main.js'],
      trusted: { main: 'dist/main.js' },
      capabilities: [
        { id: 'openwaggle.sqlite', methods: ['open', 'query', 'run', 'migrate', 'close'] },
        { id: 'openwaggle.embeddings', methods: ['info', 'embed'] },
      ],
      contributions: {
        memoryProviders: [
          {
            id: 'obsidian.vault',
            name: 'Obsidian Vault',
            description: 'Read and search notes from a local Obsidian vault.',
            storageKind: 'local',
            scopes: ['personal', 'project'],
            readOnly: true,
            settingsSectionId: 'obsidian.settings',
          },
        ],
      },
    })

    expect(validateExtensionManifest(manifest)).toEqual({ success: true, value: manifest })

    const emptyScopes = validateExtensionManifest({
      ...manifest,
      contributions: {
        memoryProviders: [
          { id: 'obsidian.vault', name: 'Obsidian Vault', storageKind: 'local', scopes: [] },
        ],
      },
    })
    expect(emptyScopes.success).toBe(false)

    const duplicateScopes = validateExtensionManifest({
      ...manifest,
      contributions: {
        memoryProviders: [
          {
            id: 'obsidian.vault',
            name: 'Obsidian Vault',
            storageKind: 'local',
            scopes: ['personal', 'personal'],
          },
        ],
      },
    })
    expect(duplicateScopes.success).toBe(false)
  })

  it('supports end-to-end ExtensionMainActivate typing and sdk.memory wiring', async () => {
    const unregister = vi.fn()
    const registerProvider = vi.fn(() => unregister)
    const notifyChanged = vi.fn()
    const sdk = createExtensionMainBrokerSdkFromInvoke(
      async () => ({
        ok: false,
        error: { code: 'transport-failed', message: 'unused' },
      }),
      { memory: { registerProvider, notifyChanged } },
    )
    const context: ExtensionMainRuntimeContext = {
      extension: {
        id: 'obsidian-memory',
        name: 'Obsidian Memory',
        version: '0.1.0',
        packagePath: '/tmp/obsidian-memory',
        scope: { kind: 'global' },
        contentHash: 'abc123',
      },
      sdk,
    }

    const activate: ExtensionMainActivate = (ctx) => {
      const stop = ctx.sdk.memory?.registerProvider(createInMemoryReadOnlyProvider())
      ctx.sdk.memory?.notifyChanged('test-vault')
      return () => {
        stop?.()
      }
    }

    const cleanup = await activate(context)
    expect(registerProvider).toHaveBeenCalledOnce()
    expect(notifyChanged).toHaveBeenCalledWith('test-vault')
    await cleanup?.()
    expect(unregister).toHaveBeenCalledOnce()
  })
})

describe('sdk.memory in a frame', () => {
  const identity = { extensionId: 'obsidian-memory', contributionId: 'obsidian.settings' } as const
  const refused: ExtensionBrokerTransport = async () => ({
    ok: false,
    error: { code: 'undeclared-capability', message: 'declares no contributions.memoryProviders' },
  })

  it('has notifyChanged and no registerProvider, in its types and at run time', () => {
    const frame = createExtensionBrokerSdk(refused, identity)
    expectTypeOf(frame.memory).toEqualTypeOf<ExtensionMemoryNotifierSdk>()
    expectTypeOf(frame.memory.notifyChanged).toEqualTypeOf<(providerId?: string) => Promise<void>>()
    expectTypeOf(frame.memory).not.toHaveProperty('registerProvider')
    expect('registerProvider' in frame.memory).toBe(false)

    const main = createExtensionMainBrokerSdkFromInvoke(async () => ({
      ok: false,
      error: { code: 'transport-failed', message: 'unused' },
    }))
    expectTypeOf(main.memory).toEqualTypeOf<ExtensionMemorySdk | undefined>()
    expect(main.memory).toBeUndefined()
  })

  it('brokers notifyChanged as openwaggle.memory with the provider id, or an empty payload', async () => {
    const transport = vi.fn<ExtensionBrokerTransport>(async (input) => ({
      ok: true,
      value: {
        extensionId: input.extensionId,
        contributionId: input.contributionId,
        capability: 'openwaggle.memory',
        method: 'notify-changed',
        notified: true,
      },
      audit: {
        extensionId: input.extensionId,
        contributionId: input.contributionId,
        capability: input.capability,
        method: input.method,
        scope: input.scope,
        outcome: 'succeeded',
        timestamp: 1_765_000_000_000,
      },
    }))
    const { memory } = createExtensionBrokerSdk(transport, identity)

    await memory.notifyChanged('vault')
    await memory.notifyChanged()

    expect(transport.mock.calls.map(([input]) => input)).toEqual([
      {
        ...identity,
        capability: 'openwaggle.memory',
        method: 'notify-changed',
        scope: { kind: 'app' },
        payload: { providerId: 'vault' },
      },
      {
        ...identity,
        capability: 'openwaggle.memory',
        method: 'notify-changed',
        scope: { kind: 'app' },
        payload: {},
      },
    ])
  })

  it('throws ExtensionCapabilityError for a refusal, a bad provider id and a bad result', async () => {
    const { memory } = createExtensionBrokerSdk(refused, identity)
    await expect(memory.notifyChanged('vault')).rejects.toMatchObject({
      name: 'ExtensionCapabilityError',
      code: 'undeclared-capability',
      capability: 'openwaggle.memory',
      method: 'notify-changed',
      message: 'declares no contributions.memoryProviders',
    })
    await expect(memory.notifyChanged('')).rejects.toMatchObject({ code: 'invalid-payload' })

    const wrongResult = createExtensionBrokerSdk(
      async (input) => ({
        ok: true,
        value: { not: 'a memory result' },
        audit: {
          extensionId: input.extensionId,
          contributionId: input.contributionId,
          capability: input.capability,
          method: input.method,
          scope: input.scope,
          outcome: 'succeeded',
          timestamp: 1,
        },
      }),
      identity,
    )
    await expect(wrongResult.memory.notifyChanged()).rejects.toMatchObject({
      code: 'invalid-payload',
    })
  })
})

runMemoryProviderContractTests({
  name: 'contract suite: read-write multi-scope provider with listBySourceSession',
  runner: { describe, it },
  createProvider: () =>
    createInMemoryReadWriteProvider({
      scopes: ['personal', 'project'],
      includeListBySourceSession: true,
    }),
})

runMemoryProviderContractTests({
  name: 'contract suite: read-write personal-only provider with list fallback',
  runner: { describe, test: it },
  createProvider: () =>
    createInMemoryReadWriteProvider({
      scopes: ['personal'],
      includeListBySourceSession: false,
    }),
})

runMemoryProviderContractTests({
  name: 'contract suite: read-only provider with setLoad and getStatus',
  runner: { describe, it },
  readOnly: true,
  readOnlySearchQuery: 'Hexagonal',
  createProvider: () => createInMemoryReadOnlyProvider(),
})

describe('contract test harness failure detection', () => {
  it('fails when a provider leaves deleted notes in search results', async () => {
    const cases: { name: string; fn: () => void | Promise<void> }[] = []
    runMemoryProviderContractTests({
      name: 'buggy-delete',
      runner: {
        describe: (_name, fn) => fn(),
        test: (name, fn) => {
          cases.push({ name, fn })
        },
      },
      createProvider: () => {
        const inner = createInMemoryReadWriteProvider({
          scopes: ['personal'],
          includeListBySourceSession: false,
        })
        const staleIndex: MemoryProviderWriteNote[] = []
        return defineMemoryProvider({
          ...inner,
          async save(request) {
            staleIndex.push(request.note)
            return inner.save(request)
          },
          async search(request) {
            const needle = request.query.toLowerCase()
            return {
              results: staleIndex
                .filter((note) => note.text.toLowerCase().includes(needle))
                .map((note) => ({ note })),
            }
          },
        })
      },
    })

    const deleteCase = cases.find((entry) => entry.name.includes('deletes notes'))
    expect(deleteCase).toBeDefined()
    await expect(deleteCase?.fn()).rejects.toThrow(/deleted note still returned by search/u)
  })
})
