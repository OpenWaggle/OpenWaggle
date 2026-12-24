import type { SourceControlProviderId } from '@shared/types/change-request'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'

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
