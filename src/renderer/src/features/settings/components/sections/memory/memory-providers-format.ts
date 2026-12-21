import { match } from '@diegogbrisa/ts-match'
import type {
  MemoryProvidersPage,
  MemoryProviderStatusView,
  MemoryProviderView,
} from '@shared/types/memory-providers'

/** Comb's provider key; a note that names no provider is Comb's. */
export const COMB_PROVIDER_KEY = 'comb'

/** Rows name their provider only when at least this many are on. */
const PROVIDERS_TO_NAME = 2

export type MemoryBadgeTone = 'neutral' | 'good' | 'warning' | 'error'

/** The status badge, and the provider's own sentence when it has one. */
export function providerStatusBadge(status: MemoryProviderStatusView) {
  return match(status)
    .with({ state: 'ready' }, () => ({ label: 'Ready', tone: 'good' as const }))
    .with({ state: 'needs-setup' }, (value) => ({
      label: 'Needs setup',
      tone: 'warning' as const,
      message: value.message,
    }))
    .with({ state: 'unavailable' }, (value) => ({
      label: 'Unavailable',
      tone: 'error' as const,
      message: value.message,
    }))
    .with({ state: 'not-running' }, () => ({
      label: 'Not running',
      tone: 'neutral' as const,
      message: 'Its extension is off or still starting.',
    }))
    .exhaustive()
}

export function storageLabel(provider: MemoryProviderView) {
  return provider.storageKind === 'local' ? 'Local' : 'Cloud'
}

export function scopesLabel(provider: MemoryProviderView) {
  const personal = provider.scopes.includes('personal')
  const project = provider.scopes.includes('project')
  if (personal && project) return 'Personal and project notes'
  return project ? 'Project notes' : 'Personal notes'
}

/** Providers new notes can go to: on, and not read-only. */
export function writableProviders(page: MemoryProvidersPage) {
  return page.providers.filter((provider) => provider.enabled && !provider.readOnly)
}

/** Providers a copy can read from and save into: on, running and not read-only. */
export function copyableProviders(page: MemoryProvidersPage) {
  return writableProviders(page).filter((provider) => provider.registered)
}

/** Every provider's display name by key, for messages that point back to where a note is kept. */
export function allProviderNames(page: MemoryProvidersPage | undefined) {
  const names: ReadonlyMap<string, string> = new Map(
    (page?.providers ?? []).map((provider) => [provider.key, provider.name]),
  )
  return names
}

/**
 * Each provider's name by key, for the note rows, only when more than one is on: with one, every
 * note comes from it and the rows need not say so.
 */
export function noteProviderNames(page: MemoryProvidersPage | undefined) {
  const on = page?.providers.filter((provider) => provider.enabled) ?? []
  if (on.length < PROVIDERS_TO_NAME) return null
  const names: ReadonlyMap<string, string> = new Map(
    on.map((provider) => [provider.key, provider.name]),
  )
  return names
}
