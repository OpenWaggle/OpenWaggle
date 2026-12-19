import { create } from 'zustand'

interface ReaderPlaceState {
  /**
   * Settings or a Sidebar page fills the main area (ADR 0091). The chat store still names the
   * Session the reader left for it, but they are not looking at that Session, so a Run that ends
   * in it is not seen.
   */
  readonly onFullPage: boolean
  readonly setOnFullPage: (onFullPage: boolean) => void
}

/**
 * Where the reader is, for code that runs outside a render and cannot ask the router: the status
 * monitor's IPC handlers. The workspace shell keeps it in step with the route; a pop-out window
 * has no full page and leaves it false.
 */
export const useReaderPlaceStore = create<ReaderPlaceState>((set) => ({
  onFullPage: false,
  setOnFullPage: (onFullPage) => set({ onFullPage }),
}))
