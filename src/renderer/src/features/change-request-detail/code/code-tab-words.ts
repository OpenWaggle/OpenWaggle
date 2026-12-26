import type { SourceControlProviderId } from '@shared/types/change-request'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import type { ListCutShort } from './use-pinned-code-reads'

/** The words the Code tab uses for its request and its host: "pull request" on GitHub. */
export interface CodeTabWords {
  /** "pull request" or "merge request". */
  readonly noun: string
  /** "GitHub", or the request's host name where the provider is unknown. */
  readonly site: string
}

function hostName(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return 'the host'
  }
}

export function codeTabWords(provider: SourceControlProviderId | null, url: string) {
  const terminology = getChangeRequestTerminology(provider)
  const words: CodeTabWords = {
    noun: terminology.singular,
    site: provider === null ? hostName(url) : terminology.providerName,
  }
  return words
}

/** "1 file", "12 files", or "100 of 240 files" while more pages wait to be read. */
export function fileCountText(loaded: number, total: number | null) {
  const shown = total === null || total <= loaded ? loaded : null
  if (shown !== null) return shown === 1 ? '1 file' : `${shown.toLocaleString('en-US')} files`
  return `${loaded.toLocaleString('en-US')} of ${(total ?? loaded).toLocaleString('en-US')} files`
}

/**
 * Why the list stops before the request's last file, said where it ends: a person must never
 * approve believing they saw every file.
 */
export function cutShortText(
  reason: ListCutShort,
  counts: { readonly loaded: number; readonly total: number },
  words: CodeTabWords,
) {
  const rest = counts.total - counts.loaded
  const missing = rest === 1 ? '1 more file is' : `${rest.toLocaleString('en-US')} more files are`
  const first = counts.loaded.toLocaleString('en-US')
  if (reason === 'at-commit') {
    return `${words.site} compares only the first ${first} files at a commit, so ${missing} not listed here.`
  }
  if (reason === 'moved') {
    return `This ${words.noun} has new commits, so ${missing} not listed here until you load them.`
  }
  return `${words.site} lists only the first ${first} files, so ${missing} not listed here.`
}
