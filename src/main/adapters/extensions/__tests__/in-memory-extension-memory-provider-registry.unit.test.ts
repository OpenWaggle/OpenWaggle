import { describe, expect, it, vi } from 'vitest'
import {
  type ExtensionMemoryProviderChangeEvent,
  extensionMemoryProviderKey,
  type RegisteredExtensionMemoryProvider,
} from '../../../ports/extension-memory-provider-registry'
import { makeInMemoryExtensionMemoryProviderRegistry } from '../in-memory-extension-memory-provider-registry'

function provider(
  extensionId: string,
  providerId: string,
  scope: Pick<RegisteredExtensionMemoryProvider, 'packageScope' | 'projectPath'> = {
    packageScope: 'global',
  },
) {
  return {
    key: extensionMemoryProviderKey(extensionId, providerId),
    extensionId,
    extensionName: extensionId,
    providerId,
    ...scope,
    definition: {
      id: providerId,
      name: providerId,
      storageKind: 'local',
      scopes: ['personal'],
      readOnly: true,
      list: async () => ({ notes: [] }),
      search: async () => ({ results: [] }),
    },
  } satisfies RegisteredExtensionMemoryProvider
}

function events(registry: ReturnType<typeof makeInMemoryExtensionMemoryProviderRegistry>) {
  const seen: ExtensionMemoryProviderChangeEvent[] = []
  registry.subscribe((event) => seen.push(event))
  return seen
}

describe('extension Memory provider registry', () => {
  it('registers, looks up and lists providers, and its unsubscribe removes only its own', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    const seen = events(registry)
    const vault = provider('obsidian', 'vault')
    const unregister = registry.register(vault)
    registry.register(provider('obsidian', 'team'))

    expect(registry.get('ext:obsidian/vault')).toBe(vault)
    expect(registry.listRegistered().map((entry) => entry.providerId)).toEqual(['vault', 'team'])

    unregister()
    unregister()
    expect(registry.get('ext:obsidian/vault')).toBeNull()
    expect(registry.listRegistered()).toHaveLength(1)
    expect(seen.map((event) => event.kind)).toEqual(['registered', 'registered', 'unregistered'])
  })

  it('lets a reload replace a provider, emitting unregistered first, and the old unsubscribe leaves the new one', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    const seen = events(registry)
    const stopOld = registry.register(provider('obsidian', 'vault'))
    const replacement = provider('obsidian', 'vault')
    registry.register(replacement)

    stopOld()

    expect(registry.get('ext:obsidian/vault')).toBe(replacement)
    expect(seen).toEqual([
      { kind: 'registered', key: 'ext:obsidian/vault', extensionId: 'obsidian' },
      { kind: 'unregistered', key: 'ext:obsidian/vault', extensionId: 'obsidian' },
      { kind: 'registered', key: 'ext:obsidian/vault', extensionId: 'obsidian' },
    ])
  })

  // Round-2 review P3: a second registration under the same key from another package scope is refused.
  it('refuses to overwrite a key from a different package scope', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    const first = provider('obsidian', 'vault', { packageScope: 'global' })
    registry.register(first)
    const seen = events(registry)

    expect(() =>
      registry.register(
        provider('obsidian', 'vault', { packageScope: 'project', projectPath: '/work/a' }),
      ),
    ).toThrow(
      /already registered from global scope and cannot be replaced from project "\/work\/a"/u,
    )
    expect(registry.get('ext:obsidian/vault')).toBe(first)
    expect(seen).toEqual([])
  })

  it('unregisters one package at a time', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    const seen = events(registry)
    registry.register(provider('obsidian', 'vault'))
    registry.register(provider('notion', 'wiki'))

    registry.unregisterForExtension('obsidian', 'project', '/work/app')
    expect(registry.listRegistered()).toHaveLength(2)

    registry.unregisterForExtension('obsidian', 'global')
    expect(registry.listRegistered().map((entry) => entry.providerId)).toEqual(['wiki'])
    expect(seen.at(-1)).toEqual({
      kind: 'unregistered',
      key: 'ext:obsidian/vault',
      extensionId: 'obsidian',
    })
  })

  it('tells subscribers which providers changed, once per provider', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    registry.register(provider('obsidian', 'vault'))
    registry.register(provider('obsidian', 'team'))
    registry.register(provider('notion', 'wiki'))
    const seen = events(registry)

    registry.notifyChanged('obsidian', 'vault')
    registry.notifyChanged('obsidian')
    registry.notifyChanged('obsidian', 'gone')

    expect(seen).toEqual([
      { kind: 'notes-changed', key: 'ext:obsidian/vault', extensionId: 'obsidian' },
      { kind: 'notes-changed', key: 'ext:obsidian/vault', extensionId: 'obsidian' },
      { kind: 'notes-changed', key: 'ext:obsidian/team', extensionId: 'obsidian' },
    ])
  })

  it('stops notifying a listener once it unsubscribes, and survives one that throws', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    const broken = vi.fn(() => {
      throw new Error('listener bug')
    })
    registry.subscribe(broken)
    const seen: string[] = []
    const stop = registry.subscribe((event) => seen.push(event.kind))

    registry.register(provider('obsidian', 'vault'))
    stop()
    registry.register(provider('obsidian', 'team'))

    expect(broken).toHaveBeenCalledTimes(2)
    expect(seen).toEqual(['registered'])
    expect(registry.listRegistered()).toHaveLength(2)
  })
})
