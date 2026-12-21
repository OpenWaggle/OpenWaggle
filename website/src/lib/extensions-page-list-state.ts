// What the extensions page shows around its list: the list, the empty state, the loading line,
// the no-match line and the count, by how many entries there are and whether the page knows yet.
import type { ExtensionDirectoryFilter } from '../../../src/shared/extensions-directory/browse'
import { EXTENSION_CATEGORY_LABELS } from '../../../src/shared/extensions-directory/contract'
import { extensionCountText } from './extensions-page'

/** What a page built from the empty committed copy says until the same-origin list answers. */
export const EXTENSIONS_LOADING_TEXT = 'Loading the extension list…'

/** What it says when that list cannot be read, since the built copy says nothing either way. */
export const EXTENSIONS_UNAVAILABLE_TEXT =
  'The extension list could not be loaded. Try again in a moment.'

/**
 * Whether the page knows what is listed: `pending` while a page built from the empty committed
 * copy waits for the same-origin list, `unavailable` when that list could not be read.
 */
export type ExtensionsListStatus = 'ready' | 'pending' | 'unavailable'

interface ListStateElements {
  readonly list: HTMLElement
  readonly controls: HTMLElement | null
  readonly count: HTMLElement | null
  readonly empty: HTMLElement | null
  readonly loading: HTMLElement | null
  readonly noMatch: HTMLElement | null
  readonly noMatchCategory: HTMLElement | null
}

/** Shows the list, the empty state, the loading line or the no-match line, and the count. */
export function showListState(
  elements: ListStateElements,
  state: {
    readonly total: number
    readonly shown: number
    readonly filter: ExtensionDirectoryFilter
    readonly status: ExtensionsListStatus
  },
) {
  const empty = state.total === 0
  const waiting = empty && state.status !== 'ready'
  elements.list.hidden = empty || state.shown === 0
  if (elements.controls) elements.controls.hidden = empty
  if (elements.empty) elements.empty.hidden = !empty || waiting
  if (elements.loading) {
    elements.loading.hidden = !waiting
    elements.loading.textContent =
      state.status === 'unavailable' ? EXTENSIONS_UNAVAILABLE_TEXT : EXTENSIONS_LOADING_TEXT
  }
  if (elements.count) {
    elements.count.hidden = empty
    elements.count.textContent = extensionCountText(state.total)
  }
  if (elements.noMatch) elements.noMatch.hidden = empty || state.shown > 0
  if (elements.noMatchCategory && state.filter !== 'all') {
    elements.noMatchCategory.textContent = EXTENSION_CATEGORY_LABELS[state.filter]
  }
}
