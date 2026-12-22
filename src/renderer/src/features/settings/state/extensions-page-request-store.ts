import type { ExtensionDirectoryFilter } from '@shared/extensions-directory/browse'
import { create } from 'zustand'

/**
 * How another page asks the Extensions page to open: on Browse with a category chosen ("Find
 * memory extensions" on the Memory page), or on Installed with one extension's details open
 * ("Manage in Extensions"). The Extensions page reads it as it opens and then clears it.
 */
export type ExtensionsPageRequest =
  | { readonly tab: 'browse'; readonly filter: ExtensionDirectoryFilter }
  | { readonly tab: 'installed'; readonly extensionId: string }

interface ExtensionsPageRequestState {
  readonly request: ExtensionsPageRequest | null
  readonly open: (request: ExtensionsPageRequest) => void
  readonly clear: () => void
}

export const useExtensionsPageRequestStore = create<ExtensionsPageRequestState>()((set) => ({
  request: null,
  open: (request) => set({ request }),
  clear: () => set({ request: null }),
}))
