import type { CodeViewItem } from '@pierre/diffs'
import type { GitFileDiff } from '@shared/types/git'
import { isSubmoduleChange } from './navigator-tree'

const KEY_SEPARATOR = '\0'
/** Ends an entry's sides; the sides are only `+` and `-`, so a path may hold it. */
const SIDES_END = ':'
const SIDE_MARK = { additions: '+', deletions: '-' } as const

const SUBMODULE_MODE_LINE = /(?<=^|\n)(?:new file|deleted file|old|new) mode 160000(?=\n|$)/u

/**
 * Each row's sides that should be hidden in Pierre's diff card header (`+` additions, `-`
 * deletions), with its path, as one string: the card options it goes into change only when these
 * do, not with every refresh of the files.
 *
 * A lineless file or a submodule change hides both sides (`+-`). A type change between a submodule
 * and a file hides only the submodule side whose "Subproject commit" line Pierre counted, while
 * ordinary single-sided edits keep both sides ("+1 -0", "+0 -1").
 */
export function uncountedSidesKey(files: readonly GitFileDiff[]) {
  return files
    .flatMap((file) => {
      const submodule = isSubmoduleChange(file)
      const lineless = file.additions === 0 && file.deletions === 0
      if (submodule || lineless) {
        return [`${SIDE_MARK.additions}${SIDE_MARK.deletions}${SIDES_END}${file.path}`]
      }
      if (!SUBMODULE_MODE_LINE.test(file.diff)) return []
      const additions = file.additions === 0 ? SIDE_MARK.additions : ''
      const deletions = file.deletions === 0 ? SIDE_MARK.deletions : ''
      const sides = `${additions}${deletions}`
      return sides === '' ? [] : [`${sides}${SIDES_END}${file.path}`]
    })
    .join(KEY_SEPARATOR)
}

function uncountedSidesByPath(key: string) {
  const entries = key === '' ? [] : key.split(KEY_SEPARATOR)
  return new Map(
    entries.map((entry) => {
      const end = entry.indexOf(SIDES_END)
      return [entry.slice(end + 1), new Set(entry.slice(0, end))] as const
    }),
  )
}

/** Where each of Pierre's header counts goes, before anything in the metadata slot. */
const COUNT_ORDER = { additions: '-2', deletions: '-1' } as const

/** The navigator's colours for its counts (FileChangeBadges). */
const COUNT_COLOR = {
  additions: 'var(--color-diff-add-mark)',
  deletions: 'var(--color-diff-remove-text)',
} as const

/**
 * Below this card width the header has no room for the change-type icon: the prefix, the icon, the
 * counts and the card's actions together are wider than the header, and the icon spilled over the
 * "+N" count (it sat outside its shrunken flex box). The navigator already names the change.
 */
const NARROW_HEADER_WIDTH = '290px'
const NARROW_HEADER_STYLE_ATTR = 'data-openwaggle-narrow-header'
const NARROW_HEADER_CSS = `:host{container-type:inline-size}@container (max-width:${NARROW_HEADER_WIDTH}){[data-change-icon]{display:none}}`

function ensureNarrowHeaderStyle(root: ShadowRoot) {
  if (root.querySelector(`style[${NARROW_HEADER_STYLE_ATTR}]`)) return
  const style = root.ownerDocument.createElement('style')
  style.setAttribute(NARROW_HEADER_STYLE_ATTR, '')
  style.textContent = NARROW_HEADER_CSS
  root.append(style)
}

const ZERO_COUNT_ATTR = 'data-openwaggle-zero-count'
const ZERO_COUNT_TEXT = { additions: '+0', deletions: '-0' } as const

function appendZeroCount(metadata: Element, kind: 'additions' | 'deletions') {
  const zero = metadata.ownerDocument.createElement('span')
  zero.setAttribute(`data-${kind}-count`, '')
  zero.setAttribute(ZERO_COUNT_ATTR, 'true')
  zero.style.order = COUNT_ORDER[kind]
  zero.style.color = COUNT_COLOR[kind]
  zero.textContent = ZERO_COUNT_TEXT[kind]
  metadata.append(zero)
}

/**
 * Give the counts in a diff card's header the navigator's form: "+a -d", in its colours, showing
 * both sides whenever any line changed ("+1 -0", "+0 -1"). A card without an added or removed line
 * (a mode-only change or a pure rename) shows none, where Pierre draws both zeros (QA round 16);
 * a submodule's commit shows none, where Pierre counts its two "Subproject commit" lines (QA round
 * 17); and a type change between a submodule and a file hides the submodule side's phantom line
 * and displays the zero side instead ("+3 -0", not "+3 -1").
 *
 * Pierre draws the counts deletions first from the card's hunks, inside the card's shadow root,
 * in a flex row ([data-metadata]). It has no option for their order, and its `unsafeCSS` would
 * move every card onto the library's custom-styles layout path, so the spans are styled after
 * each render of the card: Pierre calls this after it mounts or updates one, with the item it
 * drew. The same header is the sticky one, in the split and unified layouts alike. `uncountedKey`
 * names each row's sides that count no lines ({@link uncountedSidesKey}).
 */
export function cardHeaderCountsArranger(uncountedKey: string) {
  const uncountedSides = uncountedSidesByPath(uncountedKey)
  return function arrangeCardHeaderCounts<LAnnotation>(
    card: HTMLElement,
    _instance: unknown,
    _phase: unknown,
    { item }: { readonly item: CodeViewItem<LAnnotation> },
  ) {
    if (item.type !== 'diff') return
    // Pierre gives a dirty-only submodule no mode; its row has no counts either way.
    const lineless = item.fileDiff.hunks.every(
      (hunk) => hunk.additionLines === 0 && hunk.deletionLines === 0,
    )
    const rowUncounted = uncountedSides.get(item.fileDiff.name)
    const header = card.shadowRoot?.querySelector('[data-diffs-header]')
    if (!card.shadowRoot || !header) return
    ensureNarrowHeaderStyle(card.shadowRoot)
    for (const stale of header.querySelectorAll(`[${ZERO_COUNT_ATTR}]`)) {
      stale.remove()
    }
    const visible = { additions: false, deletions: false }
    for (const kind of ['additions', 'deletions'] as const) {
      for (const count of header.querySelectorAll<HTMLElement>(`[data-${kind}-count]`)) {
        const hidden = lineless || rowUncounted?.has(SIDE_MARK[kind]) === true
        count.hidden = hidden
        count.style.order = COUNT_ORDER[kind]
        count.style.color = COUNT_COLOR[kind]
        if (!hidden) visible[kind] = true
      }
    }
    if (visible.additions === visible.deletions) return
    const metadata = header.querySelector('[data-metadata]')
    if (!metadata) return
    appendZeroCount(metadata, visible.additions ? 'deletions' : 'additions')
  }
}
