import type { MemoryProvidersPage, MemoryProviderView } from '@shared/types/memory-providers'

/** Comb, on and where new notes are saved, as the Session Host lists it. */
export function combProvider(overrides: Partial<MemoryProviderView> = {}) {
  const view: MemoryProviderView = {
    key: 'comb',
    name: 'Comb',
    description: 'OpenWaggle’s built-in notes store: a folder of Markdown notes on this computer.',
    registered: true,
    status: { state: 'ready' },
    readOnly: false,
    storageKind: 'local',
    scopes: ['personal', 'project'],
    enabled: true,
    isDestination: true,
    ...overrides,
  }
  return view
}

/** An extension Memory provider, off until turned on. */
export function extensionProvider(
  overrides: Partial<MemoryProviderView> & Pick<MemoryProviderView, 'key' | 'name'>,
) {
  const view: MemoryProviderView = {
    extensionId: 'acme.memory',
    registered: true,
    status: { state: 'ready' },
    readOnly: false,
    storageKind: 'local',
    scopes: ['personal'],
    enabled: false,
    isDestination: false,
    ...overrides,
  }
  return view
}

export function providersPage(providers: readonly MemoryProviderView[]) {
  const destination = providers.find((provider) => provider.isDestination)
  const page: MemoryProvidersPage = {
    providers,
    saveDestination: destination?.key ?? 'comb',
  }
  return page
}

/** Comb alone, as a new install has it. */
export const COMB_ONLY = providersPage([combProvider()])
