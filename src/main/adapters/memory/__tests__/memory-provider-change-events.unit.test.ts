import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { makeInMemoryExtensionMemoryProviderRegistry } from '../../extensions/in-memory-extension-memory-provider-registry'
import { installSessionHostEventPublisher } from '../../../session-host/session-host-events'
import { publishMemoryProviderChanges } from '../memory-provider-change-events'

const VAULT = {
  key: 'ext:obsidian/vault',
  extensionId: 'obsidian',
  extensionName: 'Obsidian',
  providerId: 'vault',
  packageScope: 'global' as const,
  definition: {
    id: 'vault',
    name: 'Vault',
    storageKind: 'local' as const,
    scopes: ['personal' as const],
    readOnly: true as const,
    list: () => Promise.resolve({ notes: [] }),
    search: () => Promise.resolve({ results: [] }),
  },
}

describe('the Host tells the windows when Memory providers change (ADR 0097)', () => {
  const published: SessionHostEventPayload[] = []
  let release = () => {}

  beforeEach(() => {
    vi.useFakeTimers()
    published.length = 0
    release = installSessionHostEventPublisher((payload) => published.push(payload))
  })
  afterEach(() => {
    release()
    vi.useRealTimers()
  })

  it('publishes registered, notes-changed and unregistered events', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    publishMemoryProviderChanges(registry)

    const unregister = registry.register(VAULT)
    registry.notifyChanged('obsidian')
    unregister()
    vi.advanceTimersByTime(1000)

    expect(published).toEqual([
      { kind: 'memory-providers-changed', change: 'registered', providerKey: VAULT.key },
      { kind: 'memory-providers-changed', change: 'notes-changed', providerKey: VAULT.key },
      { kind: 'memory-providers-changed', change: 'unregistered', providerKey: VAULT.key },
    ])
  })

  it('sends a burst of one change as one event, after a pause', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    publishMemoryProviderChanges(registry)
    registry.register(VAULT)
    vi.advanceTimersByTime(1000)
    published.length = 0

    for (let index = 0; index < 50; index += 1) registry.notifyChanged('obsidian', 'vault')
    expect(published).toEqual([])
    vi.advanceTimersByTime(1000)

    expect(published).toEqual([
      { kind: 'memory-providers-changed', change: 'notes-changed', providerKey: VAULT.key },
    ])
  })

  it('stops publishing once released', () => {
    const registry = makeInMemoryExtensionMemoryProviderRegistry()
    const stop = publishMemoryProviderChanges(registry)

    registry.register(VAULT)
    stop()
    vi.advanceTimersByTime(1000)

    expect(published).toEqual([])
  })
})
