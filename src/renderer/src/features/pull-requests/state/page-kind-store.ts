import { safeDecodeUnknown, Schema, SchemaCheck } from '@shared/schema'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** The page's two tabs, in order. */
export const PAGE_KINDS = ['pull-requests', 'issues'] as const

export type PageKind = (typeof PAGE_KINDS)[number]

/** The longest address the page keeps of an open item, as its link does (`request`, `issue`). */
const MAX_ADDRESS_LENGTH = 4096

/** The open item of each tab, by its web address; null when that tab shows none. */
export type PageSelection = Readonly<Record<PageKind, string | null>>

/**
 * Where Pull requests & Issues was left: the tab, and the item open on each tab. The page opens on
 * that tab, and a tab with an item open comes back with it, after a restart too. The window's
 * storage keeps it beside the views the two tabs keep for their lists. A link to an item names its
 * own tab, whatever was left here.
 */
interface PageKindState {
  readonly kind: PageKind
  readonly selected: PageSelection
  /** Records the tab shown and the item open on it (null for none); the other tab's stays. */
  readonly remember: (kind: PageKind, selected: string | null) => void
}

const STORAGE_KEY = 'openwaggle:pull-requests-issues-page:v1'

const NO_SELECTION: PageSelection = { 'pull-requests': null, issues: null }

const address = Schema.NullOr(
  Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_ADDRESS_LENGTH))),
)

const storedSchema = Schema.Struct({
  kind: Schema.Literals(PAGE_KINDS),
  selected: Schema.Struct({ 'pull-requests': address, issues: address }),
})

/** What a restart keeps: the stored tab and items when they still decode. */
function stored(persisted: unknown) {
  const decoded = safeDecodeUnknown(storedSchema, persisted)
  return decoded.success ? decoded.data : null
}

export const usePageKindStore = create<PageKindState>()(
  persist(
    (set) => ({
      kind: 'pull-requests',
      selected: NO_SELECTION,
      remember: (kind, selected) =>
        set((state) =>
          state.kind === kind && state.selected[kind] === selected
            ? state
            : { kind, selected: { ...state.selected, [kind]: selected } },
        ),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      partialize: (state) => ({ kind: state.kind, selected: state.selected }),
      merge: (persisted, current) => ({ ...current, ...stored(persisted) }),
    },
  ),
)
