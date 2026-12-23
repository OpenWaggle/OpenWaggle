import type { JsonObject } from '@shared/types/json'
import { label, numberArg, stringArg, type ToolLabel, type Verbs } from './tool-label-parts'

/** Labels for the agent's `pull_request_*` tools (issue #702), which act on pull and merge requests. */

/** The request a call names: `#12`, the number at the end of its address, or none. */
function requestDetail(args: JsonObject) {
  const number = numberArg(args, 'number')
  if (number !== null) return `#${String(number)}`
  const url = stringArg(args, 'url')
  const fromUrl = url === null ? null : /\/(\d+)(?:\/[^/]*)?\/?$/u.exec(url)?.[1]
  return fromUrl === undefined || fromUrl === null ? url : `#${fromUrl}`
}

function verbs(running: string, done: string) {
  const pair: Verbs = { running, done }
  return pair
}

const CHECK_VERBS: Readonly<Record<string, Verbs>> = {
  list: verbs('Reading checks', 'Read checks'),
  logs: verbs('Reading check logs', 'Read check logs'),
  rerun: verbs('Re-running checks', 'Re-ran checks'),
}
const RESPOND_VERBS: Readonly<Record<string, Verbs>> = {
  comment: verbs('Commenting on pull request', 'Commented on pull request'),
  reply: verbs('Replying in a review thread', 'Replied in a review thread'),
  resolve: verbs('Resolving a review thread', 'Resolved a review thread'),
  unresolve: verbs('Reopening a review thread', 'Reopened a review thread'),
}
const REVIEW_VERBS: Readonly<Record<string, Verbs>> = {
  approve: verbs('Approving pull request', 'Approved pull request'),
  'request-changes': verbs('Requesting changes', 'Requested changes'),
  comment: verbs('Reviewing pull request', 'Reviewed pull request'),
}
const MERGE_VERBS: Readonly<Record<string, Verbs>> = {
  merge: verbs('Merging pull request', 'Merged pull request'),
  'enable-auto-merge': verbs('Turning on auto-merge', 'Turned on auto-merge'),
  'disable-auto-merge': verbs('Turning off auto-merge', 'Turned off auto-merge'),
}
const WATCH_VERBS: Readonly<Record<string, Verbs>> = {
  start: verbs('Starting pull request watch', 'Started pull request watch'),
  stop: verbs('Stopping pull request watch', 'Stopped pull request watch'),
  list: verbs('Listing pull request watches', 'Listed pull request watches'),
}

function byArgument(
  key: string,
  table: Readonly<Record<string, Verbs>>,
  fallback: string,
  title: string,
) {
  return (args: JsonObject) =>
    label(
      table[stringArg(args, key) ?? fallback] ?? verbs(title, title),
      requestDetail(args),
      title,
    )
}

/** Each tool's label builder, for the tool-label map. */
export function pullRequestLabels() {
  return [
    [
      'pull_request_read',
      (args) =>
        label(
          verbs('Reading pull request', 'Read pull request'),
          requestDetail(args),
          'pull request',
        ),
    ],
    [
      'pull_request_list',
      (args) =>
        label(
          verbs('Listing pull requests', 'Listed pull requests'),
          stringArg(args, 'involving') ?? stringArg(args, 'repository'),
          'pull requests',
        ),
    ],
    ['pull_request_checks', byArgument('action', CHECK_VERBS, 'list', 'pull request checks')],
    [
      'pull_request_create',
      (args) =>
        label(
          verbs('Opening pull request', 'Opened pull request'),
          stringArg(args, 'title'),
          'pull request',
        ),
    ],
    [
      'pull_request_update',
      (args) =>
        label(
          verbs('Updating pull request', 'Updated pull request'),
          requestDetail(args),
          'pull request update',
        ),
    ],
    ['pull_request_respond', byArgument('action', RESPOND_VERBS, 'comment', 'pull request reply')],
    ['pull_request_review', byArgument('verdict', REVIEW_VERBS, 'comment', 'pull request review')],
    ['pull_request_merge', byArgument('action', MERGE_VERBS, 'merge', 'pull request merge')],
    ['pull_request_watch', byArgument('action', WATCH_VERBS, 'start', 'pull request watch')],
  ] satisfies [string, (args: JsonObject) => ToolLabel][]
}
