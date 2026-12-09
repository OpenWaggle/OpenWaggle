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
 * The note's style beside a file name: it shrinks a thousand times faster than the name, down to
 * nothing, so in a narrow navigator (220 px) the name stays readable and the note truncates.
 */
const NOTE_STYLE = { flexShrink: 1_000, minWidth: 0 } as const

/** Why a changed file is listed without its lines; its whole text stays its title. */
export function FileOmissionNote({ omitted }: { readonly omitted: GitDiffOmission }) {
  const label = OMISSION_LABEL[omitted]
  return (
    <span title={label} style={NOTE_STYLE} className="truncate text-xs text-text-tertiary">
      {label}
    </span>
  )
}

/**
 * Pierre wraps a card's filename-suffix content in a slotted element beside the title, which
 * keeps its content's width unless told otherwise. It gives way a thousand times faster than the
 * title, so a narrow diff column (about 210 px) truncates the note, never the file name.
 */
export const OMITTED_CARD_HEADER_CSS = `
slot[name="header-filename-suffix"]::slotted(*) { min-width: 0; flex-shrink: 1000; }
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
        <span title={renamed} style={NOTE_STYLE} className="truncate text-xs text-text-tertiary">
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
