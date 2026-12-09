import type { GitDiffOmission } from '@shared/types/git'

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

/** The untracked files the Session Host counted past its listing bound. */
export function UntrackedNotListedNote({ count }: { readonly count: number }) {
  if (count <= 0) return null
  const text =
    count === 1
      ? '1 more untracked file not listed'
      : `${count.toLocaleString('en-US')} more untracked files not listed`
  return <p className="px-2 pt-1.5 text-xs text-text-tertiary">{text}</p>
}
