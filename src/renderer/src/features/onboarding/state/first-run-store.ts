import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { mainWindowStorage } from '@/shared/lib/main-window-storage'

/**
 * Where this profile is in its first run (docs/specs/first-run-onboarding.md):
 * - `open`: the first-run dialog may open, while the profile has no Session.
 * - `done`: the Welcome screen saw a Session, or the person closed the dialog. It never comes back.
 */
type FirstRunStatus = 'open' | 'done'

export interface FirstRunState {
  readonly status: FirstRunStatus
  /** Models the dialog enabled itself, so it enables one at most once per provider. */
  readonly autoEnabledProviders: readonly string[]
  readonly finish: () => void
  readonly recordAutoEnabled: (provider: string) => void
}

/** The store as a value the lazy first-run chunk reads with `getState` and `subscribe`. */
export type FirstRunStoreHandle = Pick<typeof useFirstRunStore, 'getState' | 'subscribe'>

export const useFirstRunStore = create<FirstRunState>()(
  persist(
    (set) => ({
      status: 'open',
      autoEnabledProviders: [],
      finish: () => set((state) => (state.status === 'done' ? state : { status: 'done' })),
      recordAutoEnabled: (provider) =>
        set((state) =>
          state.autoEnabledProviders.includes(provider)
            ? state
            : { autoEnabledProviders: [...state.autoEnabledProviders, provider] },
        ),
    }),
    { name: 'openwaggle:first-run:v1', storage: createJSONStorage(mainWindowStorage) },
  ),
)
