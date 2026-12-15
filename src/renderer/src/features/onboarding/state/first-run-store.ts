import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { mainWindowStorage } from '@/shared/lib/main-window-storage'

/**
 * Where this profile is in its first run (docs/specs/first-run-checklist.md):
 * - `undecided`: not known yet; nothing shows until the Session catalog has been read.
 * - `active`: a profile with no Sessions at all; the Welcome screen shows the checklist.
 * - `done`: the first Session exists, the person hid the checklist, or the profile had Sessions
 *   when the checklist first looked. It never comes back.
 */
export type FirstRunStatus = 'undecided' | 'active' | 'done'

interface FirstRunState {
  readonly status: FirstRunStatus
  /** Models the checklist enabled itself, so it enables one at most once per provider. */
  readonly autoEnabledProviders: readonly string[]
  readonly settle: (status: Exclude<FirstRunStatus, 'undecided'>) => void
  readonly recordAutoEnabled: (provider: string) => void
}

export const useFirstRunStore = create<FirstRunState>()(
  persist(
    (set) => ({
      status: 'undecided',
      autoEnabledProviders: [],
      settle: (status) =>
        set((state) => (state.status === 'done' || state.status === status ? state : { status })),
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
