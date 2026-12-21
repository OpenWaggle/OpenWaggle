import {
  type ExtensionDirectoryLayout,
  isExtensionDirectoryLayout,
} from '@shared/extensions-directory/browse'
import type { UncheckedFields } from '@shared/types/unchecked-fields'
import { isObjectValue } from '@shared/utils/object-shape'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { mainWindowStorage } from '@/shared/lib/main-window-storage'

interface ExtensionsBrowseState {
  /** Browse's list or grid, remembered between launches (issue #671). */
  readonly layout: ExtensionDirectoryLayout
  readonly setLayout: (layout: ExtensionDirectoryLayout) => void
}

const DEFAULT_LAYOUT: ExtensionDirectoryLayout = 'list'

/** A remembered value that is not a layout starts from the list. */
export function rememberedExtensionsBrowseLayout(persisted: unknown) {
  if (!isObjectValue(persisted)) return { layout: DEFAULT_LAYOUT }
  const fields: UncheckedFields<{ readonly layout: ExtensionDirectoryLayout }> = persisted
  const layout = isExtensionDirectoryLayout(fields.layout) ? fields.layout : DEFAULT_LAYOUT
  return { layout }
}

export const useExtensionsBrowseStore = create<ExtensionsBrowseState>()(
  persist(
    (set) => ({
      layout: DEFAULT_LAYOUT,
      setLayout: (layout) => set({ layout }),
    }),
    {
      name: 'openwaggle:extensions-browse:v1',
      storage: createJSONStorage(mainWindowStorage),
      partialize: ({ layout }) => ({ layout }),
      merge: (persisted, current) => ({
        ...current,
        ...rememberedExtensionsBrowseLayout(persisted),
      }),
    },
  ),
)
