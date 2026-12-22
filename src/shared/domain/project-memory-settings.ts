import { COMB_MEMORY_PROVIDER_KEY } from '../constants/memory'
import type { MemoryProvidersEnabled, ProjectMemorySettings } from '../types/memory'

/**
 * A project's two Memory switches with their defaults filled in (#622 decision 10): "Use my
 * Personal notes here" is on and "Keep notes for this project" is off until the person changes
 * them.
 */
export function projectMemorySettings(
  byProject: Readonly<Record<string, ProjectMemorySettings>>,
  projectPath: string,
) {
  const stored = byProject[projectPath]
  return {
    usePersonalNotes: stored?.usePersonalNotes ?? true,
    keepProjectNotes: stored?.keepProjectNotes ?? false,
  }
}

/**
 * Which Memory providers are on, and where new notes go (ADR 0097): Comb is on unless the person
 * turned it off, an extension provider is off until they turn it on, and the write destination is
 * Comb unless they chose another. Settings stores only the choices that differ.
 */
export function isMemoryProviderEnabled(enabled: MemoryProvidersEnabled, providerKey: string) {
  return enabled[providerKey] ?? providerKey === COMB_MEMORY_PROVIDER_KEY
}
