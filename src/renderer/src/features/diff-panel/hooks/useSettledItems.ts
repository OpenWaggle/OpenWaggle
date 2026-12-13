import type { GitFileDiff } from '@shared/types/git'
import { useState } from 'react'
import type { ParsedReviewCodeViewItem } from '@/features/diff-panel/lib/code-view-items'

/** The last fully prepared items, kept on screen while a changed file list is prepared. */
interface SettledItems {
  readonly contentKey: string
  /** The file list the items were prepared from. */
  readonly files: readonly GitFileDiff[]
  readonly items: readonly ParsedReviewCodeViewItem[]
}

/**
 * The last complete preparation of `contentKey`, remembered during render so no frame shows an
 * empty diff while a changed file list is prepared. Another diff gets null.
 *
 * Items belong to the key their files arrived with. The key names the diff (scope and tree), and
 * the loaders hand a newly selected scope its own files, or none, in the render its key changes:
 * `useDiffPanelDiffs` shows that scope's remembered diff or its loading state, never the previous
 * scope's files. `filesOfAnotherKey` is a backstop for a producer that lags by a render: a file
 * list settled under one key is never remembered as another key's diff. An empty preparation
 * means the diff went empty: what was remembered no longer exists, so it is forgotten rather than
 * shown again while a later large diff is prepared.
 */
export function useSettledItems(
  contentKey: string,
  files: readonly GitFileDiff[],
  completeItems: readonly ParsedReviewCodeViewItem[] | null,
) {
  const [settled, setSettled] = useState<SettledItems | null>(null)
  const filesOfAnotherKey = settled?.files === files && settled.contentKey !== contentKey
  if (completeItems?.length === 0 && settled !== null) setSettled(null)
  if (
    completeItems !== null &&
    completeItems.length > 0 &&
    !filesOfAnotherKey &&
    (settled?.items !== completeItems || settled.contentKey !== contentKey)
  ) {
    setSettled({ contentKey, files, items: completeItems })
  }
  return settled?.contentKey === contentKey ? settled : null
}
