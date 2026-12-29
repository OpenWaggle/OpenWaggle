import type { WatchComment } from './watch-observation'

/*
 * Bot comments a watch leaves out because they ask for nothing (issue #702 story 51), every rule
 * in this file. The rules follow T3 Code's watch (`pullRequestWatch.ts` `isRoutineBotUpdate`) and
 * match the exact shape each bot writes, so a notice in another shape still wakes. Only a
 * conversation comment can be a notice: a bot's review, or its comment on a line, asks for a
 * change and always wakes. The `pull_request_watch` tool description tells the agent the same.
 *
 * - CodeRabbit's summary or walkthrough of the request, unless its pre-merge checks list failures.
 * - CodeRabbit's acknowledgement that a review it was asked for started.
 * - CodeRabbit's notice that it reached its review limit, unless it lists failed pre-merge checks.
 * - Vercel's table of deployments, when each one is ready, building, skipped or ignored: a failed
 *   deployment, or a row it cannot read, wakes.
 */

const CODERABBIT = 'coderabbitai'
const VERCEL = 'vercel'

/** How far into a comment its opening markers are looked for. */
const HEAD_CHARS = 2000

const SUMMARY_MARKERS = [
  '<!-- This is an auto-generated comment: summarize by coderabbit.ai -->',
  '<!-- walkthrough_start -->',
]
const ACKNOWLEDGEMENT =
  /<!-- This is an auto-generated reply by CodeRabbit -->[\s\S]*?<summary>[^\p{L}<]*Actions? performed<\/summary>\s*(?:<dl>\s*<dd>\s*<br>\s*)?(?:Full review|Review) triggered\./u
const REVIEW_LIMIT =
  /<!-- This is an auto-generated comment: rate limited by coderabbit\.ai -->\s*> \[!WARNING\]\s*> ## Review limit reached\s/u
const PRE_MERGE_START = '<!-- pre_merge_checks_walkthrough_start -->'
const PRE_MERGE_END = '<!-- pre_merge_checks_walkthrough_end -->'
/** The heading carries a count; a passed check's explanation can quote the bare words. */
const PRE_MERGE_FAILURES = /Failed checks(?:: | \()\d/u

const VERCEL_INTRO =
  'The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).'
const VERCEL_METADATA = /^\[vc\]: #\S+$/u
const VERCEL_FRAME = new Set([
  '',
  '| Project | Deployment | Actions | Updated |',
  '| :--- | :----- | :------ | :------ |',
  '</details>',
])
const VERCEL_SKIPPED_SUMMARY = /^<details><summary>\d+ Skipped Deployments?<\/summary>$/u
const VERCEL_PROJECT =
  /^(?:<a href="https:\/\/vercel\.com\/[^"]+"><sup><img [^<>]+><\/sup><\/a> )?\[[\w.-]+\]\(https:\/\/vercel\.com\/[^\s()]+\)$/u
const VERCEL_DEPLOYMENT =
  /^!\[(Ready|Building|Skipped|Ignored)\]\(https:\/\/[^\s()]+\) \[\1\]\(https:\/\/[^\s()]+\)$/u
const VERCEL_ACTION = /^\[(?:Preview|v0)\]\(https:\/\/[^\s()]+\)$/u
const VERCEL_UPDATED =
  /^<relative-time datetime="[\dT:.Z-]+">[A-Z][a-z]{2} \d{1,2}, \d{4} \d{1,2}:\d{2}[ap]m UTC<\/relative-time>$/u
const VERCEL_REVIEW_BUTTON =
  /^<a href="https:\/\/vercel\.com\/vercel-agent\/request-review\?[^\s"<>]+" rel="noreferrer">.*alt="Request Review"><\/picture><\/a>$/u
const VERCEL_COLUMNS = 4

/** A login without GitHub's `[bot]` suffix, in lower case. */
function botLogin(comment: WatchComment) {
  return comment.author?.toLowerCase().replace(/\[bot\]$/u, '') ?? null
}

/** Whether CodeRabbit's pre-merge checks section, when there is one, lists failed checks. */
function preMergeFailures(body: string) {
  const start = body.indexOf(PRE_MERGE_START)
  if (start === -1) return false
  const end = body.indexOf(PRE_MERGE_END, start)
  return PRE_MERGE_FAILURES.test(body.slice(start, end === -1 ? undefined : end))
}

function isCodeRabbitNotice(body: string) {
  const head = body.slice(0, HEAD_CHARS)
  if (ACKNOWLEDGEMENT.test(head)) return true
  const summary = SUMMARY_MARKERS.some((marker) => head.includes(marker))
  return (summary || REVIEW_LIMIT.test(head)) && !preMergeFailures(body)
}

/** One row of Vercel's table: a project whose deployment is ready, building, skipped or ignored. */
function isRoutineVercelRow(line: string) {
  const row = /^\| (?<cells>.*) \|$/u.exec(line)?.groups?.cells
  if (row === undefined) return false
  const cells = row.split(' | ')
  const [project = '', deployment = '', actions = '', updated = ''] = cells
  return (
    cells.length === VERCEL_COLUMNS &&
    VERCEL_PROJECT.test(project) &&
    VERCEL_DEPLOYMENT.test(deployment) &&
    (actions === '' || actions.split(', ').every((action) => VERCEL_ACTION.test(action))) &&
    VERCEL_UPDATED.test(updated)
  )
}

function isVercelFrame(line: string) {
  return (
    VERCEL_FRAME.has(line) || VERCEL_SKIPPED_SUMMARY.test(line) || VERCEL_REVIEW_BUTTON.test(line)
  )
}

function isRoutineVercelTable(body: string) {
  const [metadata = '', intro = '', ...lines] = body.split(/\r?\n/u)
  if (!VERCEL_METADATA.test(metadata) || intro !== VERCEL_INTRO) return false
  const rows = lines.filter((line) => !isVercelFrame(line))
  return rows.length > 0 && rows.every(isRoutineVercelRow)
}

/** Whether a comment is a bot notice that asks for nothing, which a watch does not report. */
export function isBotNotice(comment: WatchComment) {
  if (comment.kind !== 'comment') return false
  const login = botLogin(comment)
  if (login === CODERABBIT) return isCodeRabbitNotice(comment.body)
  if (login === VERCEL) return isRoutineVercelTable(comment.body)
  return false
}
