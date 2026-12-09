import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'
import { fileChangeStats } from '@/features/diff-panel/lib/navigator-tree'
import { FileChangeBadges } from './FileChangeBadges'

/** What a file listed without content says instead. */
const OMISSION_LABEL: Record<GitDiffOmission, string> = {
  'too-large': 'Too large to show',
  binary: 'Binary',
  unreadable: 'Could not be read',
  'nested-repository': 'Nested repository',
}

/** Why a changed file is listed without its lines. */
export function FileOmissionNote({ omitted }: { readonly omitted: GitDiffOmission }) {
  return (
    <span className="shrink-0 truncate text-xs text-text-tertiary">{OMISSION_LABEL[omitted]}</span>
  )
}

/** A card without lines says what the tree row says: why, and the row's counts. */
export function OmittedCardNote({ file }: { readonly file: GitFileDiff }) {
  if (file.omitted === undefined) return null
  return (
    <span className="flex items-center gap-1.5">
      <FileOmissionNote omitted={file.omitted} />
      <FileChangeBadges stats={fileChangeStats(file)} />
    </span>
  )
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
