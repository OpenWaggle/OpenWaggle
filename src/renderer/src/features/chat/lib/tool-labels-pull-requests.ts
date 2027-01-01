import type { JsonObject } from '@shared/types/json'
import { label, numberArg, stringArg, type ToolLabel, type Verbs } from './tool-label-parts'

/*
 * Labels for the agent's `pull_request_*` tools (issue #702), which act on pull and merge
 * requests. A result that names its request also names its `provider`, and a GitLab one says
 * "merge request" and `!12`. Before the result, only a GitLab address (`/-/merge_requests/12`)
 * tells: a call by number alone acts on the Session remote's request, which the label does not
 * know yet, so it says GitHub's and TanStack Source's words until its result comes.
 */

const GITLAB_REQUEST_PATH = /\/-\/merge_requests\/\d+/u

interface Words {
  readonly noun: string
  readonly sign: string
}

const PULL_REQUEST: Words = { noun: 'pull request', sign: '#' }
const MERGE_REQUEST: Words = { noun: 'merge request', sign: '!' }

function resultProvider(resultDetails: unknown) {
  if (typeof resultDetails !== 'object' || resultDetails === null) return null
  if (!('provider' in resultDetails)) return null
  return typeof resultDetails.provider === 'string' ? resultDetails.provider : null
}

function wordsOf(args: JsonObject, resultDetails: unknown) {
  const provider = resultProvider(resultDetails)
  if (provider !== null) return provider === 'gitlab' ? MERGE_REQUEST : PULL_REQUEST
  const url = stringArg(args, 'url')
  return url !== null && GITLAB_REQUEST_PATH.test(url) ? MERGE_REQUEST : PULL_REQUEST
}

/** The request a call names: `#12` or `!12`, the number at the end of its address, or none. */
function requestDetail(args: JsonObject, words: Words) {
  const number = numberArg(args, 'number')
  if (number !== null) return `${words.sign}${String(number)}`
  const url = stringArg(args, 'url')
  const fromUrl = url === null ? null : /\/(\d+)(?:\/[^/]*)?\/?$/u.exec(url)?.[1]
  return fromUrl === undefined || fromUrl === null ? url : `${words.sign}${fromUrl}`
}

function verbs(running: string, done: string) {
  const pair: Verbs = { running, done }
  return pair
}

type VerbTable = (noun: string) => Readonly<Record<string, Verbs>>

const checkVerbs: VerbTable = () => ({
  list: verbs('Reading checks', 'Read checks'),
  logs: verbs('Reading check logs', 'Read check logs'),
  rerun: verbs('Re-running checks', 'Re-ran checks'),
})
const respondVerbs: VerbTable = (noun) => ({
  comment: verbs(`Commenting on ${noun}`, `Commented on ${noun}`),
  reply: verbs('Replying in a review thread', 'Replied in a review thread'),
  resolve: verbs('Resolving a review thread', 'Resolved a review thread'),
  unresolve: verbs('Reopening a review thread', 'Reopened a review thread'),
})
const reviewVerbs: VerbTable = (noun) => ({
  approve: verbs(`Approving ${noun}`, `Approved ${noun}`),
  'request-changes': verbs('Requesting changes', 'Requested changes'),
  comment: verbs(`Reviewing ${noun}`, `Reviewed ${noun}`),
})
const mergeVerbs: VerbTable = (noun) => ({
  merge: verbs(`Merging ${noun}`, `Merged ${noun}`),
  'enable-auto-merge': verbs('Turning on auto-merge', 'Turned on auto-merge'),
  'disable-auto-merge': verbs('Turning off auto-merge', 'Turned off auto-merge'),
})
const watchVerbs: VerbTable = (noun) => ({
  start: verbs(`Starting ${noun} watch`, `Started ${noun} watch`),
  stop: verbs(`Stopping ${noun} watch`, `Stopped ${noun} watch`),
  list: verbs(`Listing ${noun} watches`, `Listed ${noun} watches`),
})

function byArgument(key: string, table: VerbTable, fallback: string, title: string) {
  return (args: JsonObject, resultDetails?: unknown) => {
    const words = wordsOf(args, resultDetails)
    const named = `${words.noun} ${title}`
    return label(
      table(words.noun)[stringArg(args, key) ?? fallback] ?? verbs(named, named),
      requestDetail(args, words),
      named,
    )
  }
}

/** A tool that does one thing to the request the call names. */
function onRequest(running: string, done: string, title = '') {
  return (args: JsonObject, resultDetails?: unknown) => {
    const words = wordsOf(args, resultDetails)
    return label(
      verbs(`${running} ${words.noun}`, `${done} ${words.noun}`),
      requestDetail(args, words),
      `${words.noun}${title}`,
    )
  }
}

/** Each tool's label builder, for the tool-label map. */
export function pullRequestLabels() {
  return [
    ['pull_request_read', onRequest('Reading', 'Read')],
    [
      'pull_request_list',
      (args, resultDetails) => {
        const plural = `${wordsOf(args, resultDetails).noun}s`
        return label(
          verbs(`Listing ${plural}`, `Listed ${plural}`),
          stringArg(args, 'involving') ?? stringArg(args, 'repository'),
          plural,
        )
      },
    ],
    ['pull_request_checks', byArgument('action', checkVerbs, 'list', 'checks')],
    [
      'pull_request_create',
      (args, resultDetails) => {
        const { noun } = wordsOf(args, resultDetails)
        if (args.inspectTemplates === true) {
          return label(
            verbs(`Reading ${noun} templates`, `Read ${noun} templates`),
            null,
            `${noun} templates`,
          )
        }
        return label(verbs(`Opening ${noun}`, `Opened ${noun}`), stringArg(args, 'title'), noun)
      },
    ],
    ['pull_request_update', onRequest('Updating', 'Updated', ' update')],
    ['pull_request_respond', byArgument('action', respondVerbs, 'comment', 'reply')],
    ['pull_request_review', byArgument('verdict', reviewVerbs, 'comment', 'review')],
    ['pull_request_merge', byArgument('action', mergeVerbs, 'merge', 'merge')],
    ['pull_request_watch', byArgument('action', watchVerbs, 'start', 'watch')],
  ] satisfies [string, (args: JsonObject, resultDetails?: unknown) => ToolLabel][]
}
