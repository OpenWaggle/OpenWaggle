import type { CodeViewItem } from '@pierre/diffs'

/**
 * Hide the counts in the header of a diff card without an added or removed line: a mode-only
 * change or a pure rename. Pierre draws a diff card's `-N +M` from its hunks, and both zeros for
 * a card without any, where the file navigator beside it shows no counts (QA round 16). Pierre
 * has no option for it, and its `unsafeCSS` would move every card onto the library's
 * custom-styles layout path, so the counts are hidden after each render of the card: Pierre calls
 * this after it mounts or updates one, with the item it drew.
 */
export function hideCountsOfLinelessCard<LAnnotation>(
  card: HTMLElement,
  _instance: unknown,
  _phase: unknown,
  { item }: { readonly item: CodeViewItem<LAnnotation> },
) {
  if (item.type !== 'diff') return
  const lineless = item.fileDiff.hunks.every(
    (hunk) => hunk.additionLines === 0 && hunk.deletionLines === 0,
  )
  const counts = card.shadowRoot?.querySelectorAll<HTMLElement>(
    '[data-diffs-header] [data-additions-count], [data-diffs-header] [data-deletions-count]',
  )
  for (const count of counts ?? []) count.hidden = lineless
}
