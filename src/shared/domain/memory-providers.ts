/**
 * Which Memory providers are on, and where new notes go (ADR 0097): Comb is on unless the person
 * turned it off, an extension provider is off until they turn it on, and the write destination is
 * Comb unless they chose another. Settings stores only the choices that differ.
 */
import { COMB_MEMORY_PROVIDER_KEY } from '../constants/memory'
import type { MemoryProvidersEnabled } from '../types/memory'

export function isMemoryProviderEnabled(enabled: MemoryProvidersEnabled, providerKey: string) {
  return enabled[providerKey] ?? providerKey === COMB_MEMORY_PROVIDER_KEY
}
