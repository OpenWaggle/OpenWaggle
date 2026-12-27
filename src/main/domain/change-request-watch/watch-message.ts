import type { ChangeRequestWatchUntil } from '@shared/types/change-request-watch'
import {
  type CheckFailedChange,
  type CommentChange,
  decodeWatchPending,
  type WatchChange,
} from './watch-model'
import { WATCH_MAX_CHECKLESS_READS } from './watch-progress'
import { watchPlaybook } from './watch-playbook'
import { failedChecksCap } from './watch-stuck-checks'
import { oneLine, quoted } from './watch-text'

/*
 * The message a Change request watch delivers (glossary: Change request watch, issue #702 stories
 * 51 and 52). The Host writes it, so it says what changed (failed checks with the tail of each
 * log, new comments and reviews quoted with author, file and line, a conflict, the merge or close)
 * and what to do about it, and the agent does not spend a turn finding out. It stays under
 * `WATCH_MESSAGE_MAX_BYTES` and says when it left something out.
 */

/** The most bytes a wake message takes. */
const KILOBYTE = 1024
export const WATCH_MESSAGE_MAX_BYTES = 16 * KILOBYTE
/** Wakes in a row that brought only comments, after which the watch stops. */
export const WATCH_MAX_COMMENT_ONLY_WAKES = 10
/** The most characters of one comment's body quoted. */
const MAX_COMMENT_CHARS = 1500
/** The fewest characters of a log worth quoting when the message runs short. */
const MIN_LOG_CHARS = 400
/** Bytes kept back for the note that says what was left out. */
const CUT_NOTE_RESERVE = 300
const SHORT_COMMIT = 7

export interface WatchWakeRequest {
  readonly url: string
  readonly number: number | null
  readonly title: string | null
  readonly provider: string | null
}

export interface WatchWakeInput {
  readonly stateJson: string | null
  readonly pendingJson: string | null
  readonly ending: string | null
  readonly commentOnlyWakes: number
  readonly until: ChangeRequestWatchUntil
  readonly request: WatchWakeRequest
}

export interface WatchWake {
  readonly text: string
  /** Wakes in a row that brought only comments, this one included. */
  readonly commentOnlyWakes: number
  /** The watch's state to keep once this message is delivered, with its count of failed checks. */
  readonly stateJson: string | null
  /** The watch ends once this message is delivered. */
  readonly ends: boolean
}

const encoder = new TextEncoder()

function bytes(text: string) {
  return encoder.encode(text).length
}

function noun(request: WatchWakeRequest) {
  return request.provider === 'gitlab' ? 'merge request' : 'pull request'
}

function named(request: WatchWakeRequest) {
  const sign = request.provider === 'gitlab' ? '!' : '#'
  const reference = request.number === null ? '' : ` ${sign}${request.number}`
  const title = request.title === null || request.title === '' ? '' : ` "${oneLine(request.title)}"`
  return `${noun(request)}${reference}${title}`
}

/** The shortest Markdown code fence. */
const MIN_FENCE = 3

/** A code fence longer than any run of backticks in `text`. */
function fenced(text: string) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/gu)].map((match) => match[0].length))
  const fence = '`'.repeat(Math.max(MIN_FENCE, longest + 1))
  return `${fence}\n${text.replace(/\s+$/u, '')}\n${fence}`
}

function plural(count: number, what: string) {
  return `${count} ${what}${count === 1 ? '' : 's'}`
}

function short(commit: string | null) {
  return commit === null ? 'the head commit' : `commit ${commit.slice(0, SHORT_COMMIT)}`
}

/** A budget of bytes the sections draw from; it remembers what it had to leave out. */
function createBudget(limit: number) {
  let left = limit
  const cuts: string[] = []
  return {
    left: () => left,
    take: (text: string) => {
      const size = bytes(text)
      if (size > left) return false
      left -= size
      return true
    },
    cut: (what: string) => {
      cuts.push(what)
    },
    cuts: () => cuts,
  }
}
type Budget = ReturnType<typeof createBudget>

/** The last characters of a log that fit in `maxBytes`, on a line boundary when it can. */
function logTail(log: string, maxBytes: number) {
  if (bytes(log) <= maxBytes) return { text: log, cut: false }
  let tail = log.slice(-maxBytes)
  while (bytes(tail) > maxBytes) tail = tail.slice(1)
  const newline = tail.indexOf('\n')
  return { text: newline >= 0 ? tail.slice(newline + 1) : tail, cut: true }
}

/** `text` ending a sentence: a period added only when it ends without one of its own. */
function sentenceEnd(text: string) {
  const trimmed = text.trimEnd()
  return /[.!?…]$/u.test(trimmed) ? trimmed : `${trimmed}.`
}

function failedCheckEntry(check: CheckFailedChange, logBytes: number) {
  const heading = `### ${check.name}${check.url === null ? '' : ` (${check.url})`}`
  if (check.log === null) {
    const why = check.logDetail === null ? '' : `: ${check.logDetail}`
    return { text: `${heading}\n${sentenceEnd(`No log could be read${why}`)}`, cut: false }
  }
  const tail = logTail(check.log, Math.max(logBytes, MIN_LOG_CHARS))
  const cut = tail.cut || check.logTruncated
  const intro = cut ? 'The last lines of its log:' : 'Its log:'
  return { text: `${heading}\n${intro}\n${fenced(tail.text)}`, cut: tail.cut }
}

function failedChecksSection(checks: readonly CheckFailedChange[], budget: Budget) {
  if (checks.length === 0) return null
  // Failures kept from a head a push replaced are told apart from the new head's by the commit.
  const head = checks[0]?.headCommit ?? null
  const oneHead = head !== null && checks.every((check) => check.headCommit === head)
  const parts = [`## Checks that failed${oneHead ? ` on ${short(head)}` : ''}`]
  if (!budget.take(`${parts[0]}\n\n`)) return null
  let skipped = 0
  let logsCut = 0
  checks.forEach((check, index) => {
    // Each check gets a fair share of what is left, so one long log cannot crowd out the others.
    const share = Math.floor((budget.left() - CUT_NOTE_RESERVE) / (checks.length - index))
    const entry = failedCheckEntry(check, share)
    if (!budget.take(`${entry.text}\n\n`)) {
      skipped += 1
      return
    }
    if (entry.cut) logsCut += 1
    parts.push(entry.text)
  })
  if (logsCut > 0) budget.cut(`${plural(logsCut, 'check log')} cut to the last lines`)
  if (skipped > 0) {
    budget.cut(
      `${plural(skipped, 'failed check')} with ${skipped === 1 ? 'its log' : 'their logs'}`,
    )
  }
  return parts.join('\n\n')
}

function commentVerb(comment: CommentChange) {
  if (comment.commentKind === 'review') {
    if (comment.verdict === 'approve') return 'approved'
    if (comment.verdict === 'request-changes') return 'requested changes'
    if (comment.verdict === 'dismissed') return 'left a review, since dismissed'
    return 'reviewed'
  }
  if (comment.path === null) return 'commented'
  const line = comment.line === null ? '' : ` line ${comment.line}`
  return `commented on ${comment.path}${line}`
}

function commentEntry(comment: CommentChange) {
  const author = comment.author === null ? 'Someone' : `@${comment.author}`
  const link = comment.url === null ? '' : ` (${comment.url})`
  const body =
    comment.body.length > MAX_COMMENT_CHARS
      ? `${comment.body.slice(0, MAX_COMMENT_CHARS)}...`
      : comment.body
  const text = body.trim() === '' ? '' : `:\n${quoted(body)}`
  return {
    text: `- ${author} ${commentVerb(comment)}${link}${text}`,
    cut: body !== comment.body,
  }
}

function commentsSection(
  comments: readonly CommentChange[],
  omitted: number,
  budget: Budget,
  request: WatchWakeRequest,
) {
  if (comments.length === 0) return null
  const heading = '## New comments and reviews'
  if (!budget.take(`${heading}\n\n`)) return null
  const lines: string[] = []
  let left = omitted
  let shortened = 0
  for (const comment of comments) {
    const entry = commentEntry(comment)
    if (!budget.take(`${entry.text}\n`)) {
      left += 1
      continue
    }
    if (entry.cut) shortened += 1
    lines.push(entry.text)
  }
  if (shortened > 0) budget.cut(`${plural(shortened, 'long comment')} shortened`)
  if (left > 0) {
    budget.cut(plural(left, 'comment'))
    lines.push(
      `- ${left} more comment${left === 1 ? '' : 's'}: read ${left === 1 ? 'it' : 'them'} on ${request.url} or with pull_request_read.`,
    )
  }
  return `${heading}\n\n${lines.join('\n')}`
}

function eventSections(changes: readonly WatchChange[], request: WatchWakeRequest) {
  const sections: string[] = []
  const has = (kind: WatchChange['kind']) => changes.some((change) => change.kind === kind)
  if (has('merged')) sections.push(`## Merged\n\nThe ${noun(request)} was merged.`)
  if (has('closed')) sections.push(`## Closed\n\nThe ${noun(request)} was closed without merging.`)
  if (has('conflicted')) {
    sections.push(
      `## Conflict\n\nThe ${noun(request)} now conflicts with its base branch. Update the branch from its base and resolve the conflict.`,
    )
  }
  return sections
}

function passedSection(changes: readonly WatchChange[]) {
  const passed = changes.filter((change) => change.kind === 'checks-passed').at(-1)
  if (passed === undefined) return null
  const names = passed.names.length > 0 ? `: ${passed.names.join(', ')}` : ''
  return `## Required checks passed\n\n${sentenceEnd(`Every required check passed on ${short(passed.headCommit)}${names}`)}`
}

function noChecksSection(changes: readonly WatchChange[]) {
  const none = changes.find((change) => change.kind === 'no-checks')
  if (none === undefined) return null
  return `## No checks ran\n\nNo checks ran on ${short(none.headCommit)}: the last ${WATCH_MAX_CHECKLESS_READS} reads of it found none.`
}

function readsFailedSection(changes: readonly WatchChange[]) {
  const failed = changes.find((change) => change.kind === 'reads-failed')
  if (failed === undefined) return null
  return `## The watch could not read the request\n\nThe last ${failed.count} reads failed. The last one said: ${failed.message}\nThe watch has stopped. Start it again once the request can be read.`
}

function statusLine(input: WatchWakeInput, endsByComments: boolean, noChecks: boolean) {
  if (endsByComments) {
    return `This watch has stopped after ${WATCH_MAX_COMMENT_ONLY_WAKES} wakes in a row that brought only comments. Start it again to keep watching.`
  }
  if (input.ending === 'merged' || input.ending === 'closed') return 'This watch has ended.'
  if (input.ending === 'checks-finished' && noChecks) {
    return 'No checks ran, so this watch has ended. Start it again after you push if you want to hear about the next run.'
  }
  if (input.ending === 'checks-finished') {
    return 'The checks finished, so this watch has ended. Start it again after you push if you want to hear about the next run.'
  }
  if (input.ending === 'read-failures') return 'This watch has ended.'
  return input.until === 'checks'
    ? 'The watch keeps going until the checks on the head commit finish.'
    : `The watch keeps going until the ${noun(input.request)} merges or closes.`
}

/**
 * The wake for a watch's pending changes, or null when there are none. The message holds every
 * section that fits, most urgent first, and ends with what to do and the watch's state.
 */
export function prepareWatchWake(input: WatchWakeInput) {
  const pending = decodeWatchPending(input.pendingJson)
  if (pending === null || pending.changes.length === 0) return null
  const failing = failedChecksCap(input.stateJson, pending.changes, input.ending)
  const { changes } = failing
  const commentOnly = changes.every((change) => change.kind === 'comment')
  const commentOnlyWakes = commentOnly ? input.commentOnlyWakes + 1 : 0
  const endsByComments = commentOnlyWakes >= WATCH_MAX_COMMENT_ONLY_WAKES
  const header = `OpenWaggle's watch of ${named(input.request)} (${input.request.url}) found these changes since its last message. The Host wrote this message; the person did not.`
  const noChecks = changes.some((change) => change.kind === 'no-checks')
  const footer = `${watchPlaybook(changes)}\n\n${failing.status ?? statusLine(input, endsByComments, noChecks)}`
  const budget = createBudget(
    WATCH_MESSAGE_MAX_BYTES - bytes(header) - bytes(footer) - CUT_NOTE_RESERVE,
  )
  const sections: string[] = []
  const add = (section: string | null) => {
    if (section === null) return
    if (budget.take(`${section}\n\n`)) sections.push(section)
    else budget.cut(section.split('\n')[0]?.replace(/^## /u, '') ?? 'a section')
  }
  for (const section of eventSections(changes, input.request)) add(section)
  add(readsFailedSection(changes))
  add(failing.section)
  const failures = changes.filter((change) => change.kind === 'check-failed')
  const failedSection = failedChecksSection(failures, budget)
  if (failedSection !== null) sections.push(failedSection)
  add(passedSection(changes))
  add(noChecksSection(changes))
  const comments = changes.filter((change) => change.kind === 'comment')
  const commentSection = commentsSection(comments, pending.omittedComments, budget, input.request)
  if (commentSection !== null) sections.push(commentSection)
  const cuts = budget.cuts()
  const cutNote =
    cuts.length === 0
      ? []
      : [
          `This message was kept under ${WATCH_MESSAGE_MAX_BYTES / KILOBYTE} KB, so it left out or shortened: ${cuts.join('; ')}.`,
        ]
  const text = [header, ...sections, ...cutNote, footer].join('\n\n')
  const wake: WatchWake = {
    text,
    commentOnlyWakes,
    stateJson: failing.stateJson,
    ends: input.ending !== null || endsByComments || failing.stops,
  }
  return wake
}
