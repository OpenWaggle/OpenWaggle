import {
  USAGE_COST_LAYOUTS,
  USAGE_COST_RANGE_PRESETS,
  type UsageCostLayout,
  type UsageCostQuery,
} from '@shared/types/usage-cost'
import type { UncheckedFields } from '@shared/types/unchecked-fields'
import { isObjectValue } from '@shared/utils/object-shape'
import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'

export const USAGE_COST_METRICS = ['cost', 'tokens'] as const
/** What the page's charts, lists and rankings measure: spend or tokens. */
export type UsageCostMetric = (typeof USAGE_COST_METRICS)[number]

/** What the page remembers on this machine (docs/specs/usage-cost-layouts.md). */
type UsageCostRangePreset = UsageCostQuery['preset']

interface UsageCostPreferences {
  readonly layout: UsageCostLayout
  readonly metric: UsageCostMetric
  readonly preset: UsageCostRangePreset
}

interface UsageCostPreferencesState extends UsageCostPreferences {
  readonly setLayout: (layout: UsageCostLayout) => void
  readonly setMetric: (metric: UsageCostMetric) => void
  readonly setPreset: (preset: UsageCostRangePreset) => void
}

export const DEFAULT_USAGE_COST_PREFERENCES: UsageCostPreferences = {
  layout: 'projects',
  metric: 'cost',
  preset: '30d',
}

const STORAGE_KEY = 'openwaggle:usage-cost:v1'

/** Memory-backed storage so the store is safe to construct without a DOM (tests). */
function resolveStorage() {
  if (typeof window !== 'undefined') {
    const storage: StateStorage = window.localStorage
    return storage
  }
  const memory = new Map<string, string>()
  const storage: StateStorage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value)
    },
    removeItem: (key) => {
      memory.delete(key)
    },
  }
  return storage
}

function oneOf<Value extends string>(options: readonly Value[], value: unknown, fallback: Value) {
  return options.find((option) => option === value) ?? fallback
}

/** A stored value is read field by field; an unreadable field falls back to its default. */
export function rememberedUsageCostPreferences(persisted: unknown) {
  if (!isObjectValue(persisted)) return DEFAULT_USAGE_COST_PREFERENCES
  const fields: UncheckedFields<UsageCostPreferences> = persisted
  const result: UsageCostPreferences = {
    layout: oneOf(USAGE_COST_LAYOUTS, fields.layout, DEFAULT_USAGE_COST_PREFERENCES.layout),
    metric: oneOf(USAGE_COST_METRICS, fields.metric, DEFAULT_USAGE_COST_PREFERENCES.metric),
    preset: oneOf(USAGE_COST_RANGE_PRESETS, fields.preset, DEFAULT_USAGE_COST_PREFERENCES.preset),
  }
  return result
}

/**
 * The Usage layout tab, the Cost/Tokens switch and the range. Ticked projects and a pinned day
 * are not here: they reset on every visit (`usage-cost-page-store.ts`).
 */
export const useUsageCostPreferencesStore = create<UsageCostPreferencesState>()(
  persist(
    (set) => ({
      ...DEFAULT_USAGE_COST_PREFERENCES,
      setLayout: (layout) => set({ layout }),
      setMetric: (metric) => set({ metric }),
      setPreset: (preset) => set({ preset }),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(resolveStorage),
      partialize: ({ layout, metric, preset }) => {
        const result: UsageCostPreferences = { layout, metric, preset }
        return result
      },
      merge: (persisted, current) => ({ ...current, ...rememberedUsageCostPreferences(persisted) }),
    },
  ),
)
