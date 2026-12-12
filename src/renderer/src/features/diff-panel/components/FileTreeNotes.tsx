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

/**
 * A note beside a file name, its whole text its title. Below about one ellipsis of room (9.7 px at
 * 12 px) Chromium drops the ellipsis and clips the text, which drew a stray dot or a cut letter
 * after the name, so the text, at least `min-w-3` wide (0.75 rem, its `text-xs` size), wraps
 * whole onto a second line the one-line wrapper clips, after a spacer that holds the first line's
 * height. Not a size container: it would take the note out of the width Pierre's card header
 * sizes to its content. At most its own width (`max-w-max`): two notes grow from nothing and share
 * the room equally, and a short one leaves the rest to the other, so a renamed card's old name is
 * whole wherever the header fits both, as it was before they shared.
 */
function ClippedNote({ text }: { readonly text: string }) {
  return (
    <span style={NOTE_STYLE} className="flex h-lh max-w-max flex-wrap overflow-hidden text-xs">
      <span aria-hidden="true" className="h-lh" />
      <span title={text} className="min-w-3 grow basis-0 truncate text-text-tertiary">
        {text}
      </span>
    </span>
  )
}

/** Why a changed file is listed without its lines. */
export function FileOmissionNote({ omitted }: { readonly omitted: GitDiffOmission }) {
  return <ClippedNote text={OMISSION_LABEL[omitted]} />
}

/**
 * What changed in a file whose mode alone changed, or "Submodule" for a submodule's commit, as a
 * binary file's note says "Binary".
 */
export function FileModeNote({ text }: { readonly text: string }) {
  return <ClippedNote text={text} />
}

/**
 * Beside the title of a card without lines, what the tree row says: why. Pierre puts it in the
 * filename-suffix slot, whose wrapper the app's stylesheet sizes (`globals.css`, `.diff-chrome`).
 * A file card has no change icon or old name of its own, so a rename's old name, read from the
 * patch header, is said too.
 */
export function OmittedCardSuffix({ file }: { readonly file: GitFileDiff }) {
  if (file.omitted === undefined) return null
  const renamedFrom = parseCodeViewItems([file])[0]?.fileDiff.prevName
  const renamed = renamedFrom === undefined ? null : `Renamed from ${renamedFrom}`
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {/* Both grow from nothing, so they share what the title leaves equally. */}
      {renamed === null ? null : <ClippedNote text={renamed} />}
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
