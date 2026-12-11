import type { CodeViewItem } from '@pierre/diffs'
import type { GitFileDiff } from '@shared/types/git'
import { isSubmoduleChange } from './navigator-tree'

const KEY_SEPARATOR = '\0'
/** Ends an entry's sides; the sides are only `+` and `-`, so a path may hold it. */
const SIDES_END = ':'
const SIDE_MARK = { additions: '+', deletions: '-' } as const

/**
 * Each row's sides that count no lines (`+` additions, `-` deletions), with its path, as one
 * string: the card options it goes into change only when these do, not with every refresh of the
 * files. A submodule's change counts none on either side (`isSubmoduleChange`).
 */
export function uncountedSidesKey(files: readonly GitFileDiff[]) {
  return files
    .flatMap((file) => {
      const submodule = isSubmoduleChange(file)
      const additions = submodule || file.additions === 0 ? SIDE_MARK.additions : ''
      const deletions = submodule || file.deletions === 0 ? SIDE_MARK.deletions : ''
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
 * Give the counts in a diff card's header the navigator's form: "+a -d", in its colours, and only
 * the sides its row counts. A card without an added or removed line (a mode-only change or a pure
 * rename) shows none, where Pierre draws both zeros (QA round 16); a submodule's commit none,
 * where Pierre counts its two "Subproject commit" lines (QA round 17); and a type change between
 * a submodule and a file only the file's lines, where Pierre counts the submodule side's line,
 * which the card still draws ("+3", not "+3 -1").
 *
 * Pierre draws the counts deletions first from the card's hunks, inside the card's shadow root,
 * in a flex row ([data-metadata]). It has no option for their order, and its `unsafeCSS` would
 * move every card onto the library's custom-styles layout path, so the spans are styled after
 * each render of the card: Pierre calls this after it mounts or updates one, with the item it
 * drew. Only the CSS order, colour and `hidden` change, so no node moves, no text changes and the
 * header keeps its height. The same header is the sticky one, in the split and unified layouts
 * alike. `uncountedKey` names each row's sides that count no lines ({@link uncountedSidesKey}).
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
    for (const kind of ['additions', 'deletions'] as const) {
      for (const count of header?.querySelectorAll<HTMLElement>(`[data-${kind}-count]`) ?? []) {
        count.hidden = lineless || rowUncounted?.has(SIDE_MARK[kind]) === true
        count.style.order = COUNT_ORDER[kind]
        count.style.color = COUNT_COLOR[kind]
      }
    }
  }
}
