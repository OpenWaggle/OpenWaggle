import type { CodeViewItem } from '@pierre/diffs'

/** The mode of a submodule's entry (a gitlink), which Pierre reads from the patch. */
const GITLINK_MODE = '160000'

/** Where each of Pierre's header counts goes, before anything in the metadata slot. */
const COUNT_ORDER = { additions: '-2', deletions: '-1' } as const

/** The navigator's colours for its counts (FileChangeBadges). */
const COUNT_COLOR = {
  additions: 'var(--color-diff-add-mark)',
  deletions: 'var(--color-diff-remove-text)',
} as const

/**
 * Give the counts in a diff card's header the navigator's form: "+a -d", in its colours, and none
 * for a card without an added or removed line (a mode-only change or a pure rename), where Pierre
 * draws both zeros (QA round 16), or for a submodule's commit, whose two "Subproject commit"
 * lines Pierre counts (QA round 17).
 *
 * Pierre draws the counts deletions first from the card's hunks, inside the card's shadow root,
 * in a flex row ([data-metadata]). It has no option for their order, and its `unsafeCSS` would
 * move every card onto the library's custom-styles layout path, so the spans are styled after
 * each render of the card: Pierre calls this after it mounts or updates one, with the item it
 * drew. Only the CSS order and colour change, so no node moves and the header keeps its height.
 * The same header is the sticky one, in the split and unified layouts alike.
 */
export function arrangeCardHeaderCounts<LAnnotation>(
  card: HTMLElement,
  _instance: unknown,
  _phase: unknown,
  { item }: { readonly item: CodeViewItem<LAnnotation> },
) {
  if (item.type !== 'diff') return
  // A submodule's "Subproject commit" lines are no lines of a file: its card has no counts either.
  const lineless =
    item.fileDiff.mode === GITLINK_MODE ||
    item.fileDiff.prevMode === GITLINK_MODE ||
    item.fileDiff.hunks.every((hunk) => hunk.additionLines === 0 && hunk.deletionLines === 0)
  const header = card.shadowRoot?.querySelector('[data-diffs-header]')
  for (const kind of ['additions', 'deletions'] as const) {
    for (const count of header?.querySelectorAll<HTMLElement>(`[data-${kind}-count]`) ?? []) {
      count.hidden = lineless
      count.style.order = COUNT_ORDER[kind]
      count.style.color = COUNT_COLOR[kind]
    }
  }
}
