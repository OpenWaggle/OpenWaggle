import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'
import { parseCodeViewItems } from '@/features/diff-panel/lib/code-view-items'
import { fileChangeStats } from '@/features/diff-panel/lib/navigator-tree'
import { FileChangeBadges } from './FileChangeBadges'

/** What a file listed without content says instead. */
const OMISSION_LABEL: Record<GitDiffOmission, string> = {
  'too-large': 'Too large to show',
  binary: 'Binary',
  unreadable: 'Could not be read',
  'nested-repository': 'Nested repository',
}

/**
 * The note's style beside a file name: it starts from nothing (basis 0) and grows into the room
 * the name leaves, truncating at its end, so the name keeps its own width until the row is
 * narrower than the name alone. Not a shrink ratio: flex shrink is weighted by base size, so a
 * note shrinking even 1,000 times faster left the name a sub-pixel share of the overflow, and its
 * ellipsis drew "…g.txt".
 */
const NOTE_STYLE = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 } as const

/** Why a changed file is listed without its lines; its whole text stays its title. */
export function FileOmissionNote({ omitted }: { readonly omitted: GitDiffOmission }) {
  const label = OMISSION_LABEL[omitted]
  return (
    <span title={label} style={NOTE_STYLE} className="truncate text-xs text-text-tertiary">
      {label}
    </span>
  )
}

/** A rename's old name keeps its own width before the note, and truncates once the room is gone. */
const RENAMED_STYLE = { minWidth: 0 } as const

/**
 * Pierre wraps a card's filename-suffix content in a slotted element beside the title, which
 * keeps its content's width unless told otherwise. As the tree's note does (`NOTE_STYLE`), it
 * starts from nothing and grows into what the title leaves, so a narrow diff column (about 210 px)
 * truncates the note, never the file name; a shrink ratio still cut the title by a sub-pixel.
 * Pierre's title is untouched, and only a card without lines fills this slot.
 */
export const OMITTED_CARD_HEADER_CSS = `
slot[name="header-filename-suffix"]::slotted(*) { flex: 1 1 0; min-width: 0; }
`

/**
 * Beside the title of a card without lines, what the tree row says: why. A file card has no change
 * icon or old name of its own, so a rename's old name, read from the patch header, is said too.
 */
export function OmittedCardSuffix({ file }: { readonly file: GitFileDiff }) {
  if (file.omitted === undefined) return null
  const renamedFrom = parseCodeViewItems([file])[0]?.fileDiff.prevName
  const renamed = renamedFrom === undefined ? null : `Renamed from ${renamedFrom}`
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {renamed === null ? null : (
        <span title={renamed} style={RENAMED_STYLE} className="truncate text-xs text-text-tertiary">
          {renamed}
        </span>
      )}
      <FileOmissionNote omitted={file.omitted} />
    </span>
  )
}

/** In the metadata of a card without lines, the tree row's counts and status. */
export function OmittedCardCounts({ file }: { readonly file: GitFileDiff }) {
  return file.omitted === undefined ? null : <FileChangeBadges stats={fileChangeStats(file)} />
}

export interface UntrackedNoteState {
  /** Untracked files the Session Host counted past its listing bound. */
  readonly notListed: number
  /** The Session Host could not list the untracked files at all. */
  readonly unavailable: boolean
}

export const NO_UNTRACKED_NOTE: UntrackedNoteState = { notListed: 0, unavailable: false }

function untrackedNoteText({ notListed, unavailable }: UntrackedNoteState) {
  if (unavailable) return 'Untracked files could not be listed'
  if (notListed <= 0) return null
  return notListed === 1
    ? '1 more untracked file not listed'
    : `${notListed.toLocaleString('en-US')} more untracked files not listed`
}

/** What the tree says about the untracked files it does not list. */
export function UntrackedNote({ state }: { readonly state: UntrackedNoteState }) {
  const text = untrackedNoteText(state)
  if (text === null) return null
  return <p className="px-2 pt-1.5 text-xs text-text-tertiary">{text}</p>
}
