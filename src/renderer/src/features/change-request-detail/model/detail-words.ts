import type { ChangeRequestState, SourceControlProviderId } from '@shared/types/change-request'

/** The branch a request merges into, in each host's word for it. */
export const BASE_BRANCH_LABEL: Readonly<Record<SourceControlProviderId, string>> = {
  github: 'Base branch',
  gitlab: 'Target branch',
  'tanstack-source': 'Base branch',
}

/* The header's sentence about what the request merges, in the words of its state. */

function commitsText(count: number | null) {
  if (count === null) return 'its commits'
  return `${count.toLocaleString()} ${count === 1 ? 'commit' : 'commits'}`
}

/**
 * "mkoval wants to merge 3 commits into", for the branches that follow. A merged request's
 * author no longer wants anything, and the host does not say who merged it.
 */
export function mergeSentenceLead(
  state: ChangeRequestState,
  author: string | null,
  commits: number | null,
) {
  const who = author ?? 'The author'
  const what = commitsText(commits)
  if (state === 'merged') return `${what} by ${who} merged into`
  if (state === 'closed') return `${who} wanted to merge ${what} into`
  return `${who} wants to merge ${what} into`
}

/**
 * The same lead on a narrow detail, without the author (the list row and the conversation name
 * them): "3 commits into", "14 commits merged into".
 */
export function mergeSentenceShortLead(state: ChangeRequestState, commits: number | null) {
  const what = commits === null ? 'Its commits' : commitsText(commits)
  return state === 'merged' ? `${what} merged into` : `${what} into`
}

/** Why a request outside every project can be read but not worked on (story 45), said one way. */
/** Why Watch is off: the head's checks have finished, so a watch until they finish would end at once. */
export const WATCH_CHECKS_FINISHED_EXPLANATION =
  'The checks on this head have finished, so a watch would end at once. Watch after the next push to hear how its checks end.'

export const NOT_A_PROJECT_EXPLANATION =
  'This repository is not one of your projects. You can read and review the request. To work on it, add a clone of the repository as a project.'
