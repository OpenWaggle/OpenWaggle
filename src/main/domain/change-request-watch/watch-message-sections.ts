import type { ChangeRequestWatchUntil } from '@shared/types/change-request-watch'
import type { WaitingCheckEntry, WatchChange } from './watch-model'
import { WATCH_NO_CHECKS_MS } from './watch-check-findings'

/*
 * The short sections of a watch's message (`watch-message.ts`): the merge, close or conflict, the
 * checks passing, checks that wait on a person, no checks on a head, failed reads, and the line
 * that says whether the watch goes on.
 */

const SHORT_COMMIT = 7
const MINUTE_MS = 60_000

/** What the request is called on its host. */
export function noun(provider: string | null) {
  return provider === 'gitlab' ? 'merge request' : 'pull request'
}

export function short(commit: string | null) {
  return commit === null ? 'the head commit' : `commit ${commit.slice(0, SHORT_COMMIT)}`
}

/** `text` ending a sentence: a period added only when it ends without one of its own. */
export function sentenceEnd(text: string) {
  const trimmed = text.trimEnd()
  return /[.!?…]$/u.test(trimmed) ? trimmed : `${trimmed}.`
}

function has(changes: readonly WatchChange[], kind: WatchChange['kind']) {
  return changes.some((change) => change.kind === kind)
}

export function eventSections(changes: readonly WatchChange[], provider: string | null) {
  const sections: string[] = []
  const what = noun(provider)
  if (has(changes, 'merged')) sections.push(`## Merged\n\nThe ${what} was merged.`)
  if (has(changes, 'closed')) sections.push(`## Closed\n\nThe ${what} was closed without merging.`)
  if (has(changes, 'conflicted')) {
    sections.push(
      `## Conflict\n\nThe ${what} now conflicts with its base branch. Update the branch from its base and resolve the conflict.`,
    )
  }
  return sections
}

export function passedSection(changes: readonly WatchChange[]) {
  const passed = changes.filter((change) => change.kind === 'checks-passed').at(-1)
  if (passed === undefined) return null
  const names = passed.names.length > 0 ? `: ${passed.names.join(', ')}` : ''
  return `## Required checks passed\n\n${sentenceEnd(`Every required check passed on ${short(passed.headCommit)}${names}`)}`
}

function waitingLine(check: WaitingCheckEntry) {
  const link = check.url === null ? '' : ` (${check.url})`
  const whom =
    check.waitingFor === 'environment-review'
      ? `a reviewer of the ${check.environment === null ? 'deployment' : `"${check.environment}"`} environment to approve the deployment`
      : `a maintainer to approve its workflow run${check.author === null ? '' : `, which @${check.author} started`}`
  return `- ${check.name}${link} waits for ${whom}.`
}

export function waitingSection(changes: readonly WatchChange[]) {
  const waiting = changes.filter((change) => change.kind === 'checks-waiting').at(-1)
  if (waiting === undefined) return null
  const lines = waiting.checks.map(waitingLine)
  return `## Checks waiting for a person\n\nThese checks on ${short(waiting.headCommit)} wait for a person on the host, not for a fix:\n${lines.join('\n')}`
}

export function noChecksSection(changes: readonly WatchChange[]) {
  const none = changes.find((change) => change.kind === 'no-checks')
  if (none === undefined) return null
  return `## No checks started\n\nNo checks started on ${short(none.headCommit)} in the ${WATCH_NO_CHECKS_MS / MINUTE_MS} minutes after the watch first found it without any.`
}

export function readsFailedSection(changes: readonly WatchChange[]) {
  const failed = changes.find((change) => change.kind === 'reads-failed')
  if (failed === undefined) return null
  return `## The watch could not read the request\n\nThe last ${failed.count} reads failed. The last one said: ${failed.message}\nThe watch has stopped. Start it again once the request can be read.`
}

const AGAIN = 'Start it again after you push if you want to hear about the next run.'

/** Why a watch until checks ended. */
function checksEndedLine(changes: readonly WatchChange[]) {
  if (has(changes, 'no-checks')) {
    return `No checks started on the head commit, so this watch has ended. ${AGAIN}`
  }
  if (has(changes, 'checks-waiting')) {
    return 'The other checks finished and the rest wait for a person, so this watch has ended. Start it again once they are approved if you want to hear how they end.'
  }
  return `The checks finished, so this watch has ended. ${AGAIN}`
}

/** What the message says of the watch going on or ending. */
export interface WatchStatusInput {
  readonly ending: string | null
  readonly until: ChangeRequestWatchUntil
  readonly provider: string | null
  readonly endsByComments: boolean
  readonly maxCommentOnlyWakes: number
}

export function statusLine(input: WatchStatusInput, changes: readonly WatchChange[]) {
  if (input.endsByComments) {
    return `This watch has stopped after ${input.maxCommentOnlyWakes} wakes in a row that brought only comments. Start it again to keep watching.`
  }
  if (input.ending === 'checks-finished') return checksEndedLine(changes)
  if (input.ending !== null) return 'This watch has ended.'
  return input.until === 'checks'
    ? 'The watch keeps going until the checks on the head commit finish.'
    : `The watch keeps going until the ${noun(input.provider)} merges or closes.`
}
