import type { KeyboardEvent } from 'react'

/*
 * The keys of a field a person writes in and sends: a comment, a reply, a line comment, an edit
 * of a title or a description. One handler, so no composer forgets the input method's keys.
 */

export interface ComposerKeyActions {
  /** Mod+Enter: send or save. */
  readonly save: () => void
  /** Escape: close the composer. Without it, Escape is left to what surrounds the field. */
  readonly cancel?: () => void
}

/**
 * Mod+Enter saves; Escape cancels, and the page or pane around the field never sees it (a page
 * Escape that leaves a view would otherwise leave with the text). A key pressed while an input
 * method composes text (Japanese, Chinese, Korean) belongs to the input method: Enter picks a
 * candidate and Escape drops the composition, so neither saves nor cancels.
 */
export function composerKeyDown({ save, cancel }: ComposerKeyActions) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      save()
      return
    }
    if (event.key !== 'Escape' || cancel === undefined) return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }
}
