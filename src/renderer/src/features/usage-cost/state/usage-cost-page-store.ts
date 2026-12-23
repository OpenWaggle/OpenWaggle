import type { UsageCostQuery } from '@shared/types/usage-cost'
import { create } from 'zustand'

/**
 * The Usage & Cost page's state for one visit: the origin filter, the ticked projects, the pinned
 * day and the chart height. None of it is remembered, so a filter left from an earlier visit never
 * makes the totals look wrong (docs/specs/usage-cost-layouts.md). The page resets it when it closes.
 */
interface UsageCostPageState {
  readonly origin: UsageCostQuery['origin']
  /** Ticked projects by `projectKey`; none ticked shows every project. */
  readonly ticked: readonly string[]
  /** The pinned chart bar: a day, or a week's first day when the chart groups by week. */
  readonly pinned: string | null
  readonly tallChart: boolean
  readonly setOrigin: (origin: UsageCostQuery['origin']) => void
  readonly toggleProject: (key: string) => void
  readonly clearTicked: () => void
  readonly togglePinned: (key: string) => void
  readonly unpin: () => void
  readonly toggleTallChart: () => void
  readonly reset: () => void
}

const INITIAL_PAGE_STATE = {
  origin: 'all',
  ticked: [],
  pinned: null,
  tallChart: false,
} satisfies Pick<UsageCostPageState, 'origin' | 'ticked' | 'pinned' | 'tallChart'>

export const useUsageCostPageStore = create<UsageCostPageState>()((set) => ({
  ...INITIAL_PAGE_STATE,
  setOrigin: (origin) => set({ origin }),
  toggleProject: (key) =>
    set(({ ticked }) => ({
      ticked: ticked.includes(key) ? ticked.filter((entry) => entry !== key) : [...ticked, key],
    })),
  clearTicked: () => set({ ticked: [] }),
  togglePinned: (key) => set(({ pinned }) => ({ pinned: pinned === key ? null : key })),
  unpin: () => set({ pinned: null }),
  toggleTallChart: () => set(({ tallChart }) => ({ tallChart: !tallChart })),
  reset: () => set(INITIAL_PAGE_STATE),
}))
