import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestCheck,
  ChangeRequestChecksState,
} from '@shared/types/change-request-hosted'
import { httpsLink } from '../change-request-driver-support'
import type { GithubCheck } from './github-driver-check-contexts'
import { nodesOf } from './github-driver-schemas'

/*
 * GitHub Actions workflow runs that wait for a maintainer's approval: a run from a fork, from a
 * first-time contributor or from a bot, held by the repository's "Approval for running fork pull
 * request workflows" setting. Such a run has no check run until a maintainer approves it, so the
 * status rollup does not list it and its state stays as if it were not there. The head commit's
 * check suites do: the run's suite, from the GitHub Actions app, has the conclusion
 * ACTION_REQUIRED (REST lists the same run as `status: completed`, `conclusion: action_required`).
 * Each such suite is one `pending` check with `waitingOn` a workflow approval, until the run is
 * approved and its jobs report as check runs.
 */

const WORKFLOW_RUN_PREFIX = 'workflow-run:'
const ACTIONS_APP = 'github-actions'
const WAITING_CONCLUSION = 'ACTION_REQUIRED'
/** Check suites read on the head commit; every app's and every run's suite counts toward it. */
const CHECK_SUITES = 100

/**
 * The head commit's check suites, filtered by app slug rather than `filterBy: { appId }`, since
 * GitHub Actions has another app id on an Enterprise Server. Past the first `CHECK_SUITES` a
 * waiting run is not seen: `hasNextPage` says so (`suitesCut`), and the checks read is then
 * `truncated`. `directive` is a GraphQL directive, such as the checks read's `@include` that reads
 * the suites on its first page only.
 */
export function checkSuitesSelection(directive = '') {
  return `checkSuites(first: ${CHECK_SUITES})${directive} { pageInfo { hasNextPage } nodes {
  conclusion app { slug } workflowRun { databaseId url workflow { name } }
} }`
}

export const CHECK_SUITES_SELECTION = checkSuitesSelection()

const CheckSuiteSchema = Schema.Struct({
  conclusion: Schema.NullOr(Schema.String),
  app: Schema.NullOr(Schema.Struct({ slug: Schema.String })),
  workflowRun: Schema.NullOr(
    Schema.Struct({
      databaseId: Schema.NullOr(Schema.Number),
      url: Schema.NullOr(Schema.String),
      workflow: Schema.Struct({ name: Schema.String }),
    }),
  ),
})

export const CheckSuitesSchema = Schema.optionalKey(
  Schema.NullOr(
    Schema.Struct({
      pageInfo: Schema.optionalKey(Schema.Struct({ hasNextPage: Schema.Boolean })),
      nodes: Schema.NullOr(Schema.Array(Schema.NullOr(CheckSuiteSchema))),
    }),
  ),
)

type GithubCheckSuites = SchemaType<typeof CheckSuitesSchema>

/** Where a waiting run the read missed is, for a sentence that ends "…, or it is <this>". */
export const PAST_READ_SUITES = `a workflow run past the first ${String(CHECK_SUITES)} check suites OpenWaggle reads`

/** The head has more check suites than were read, so a waiting run may be among the rest. */
export function suitesCut(suites: GithubCheckSuites | undefined) {
  return suites?.pageInfo?.hasNextPage === true
}

/** Why a waiting run has no log and no re-run. */
export const WAITING_RUN_NOTE =
  'This workflow run has not started: it waits for a maintainer to approve it on GitHub.'

/** A workflow run of the head that waits for a maintainer to approve it. */
export interface WaitingWorkflowRun {
  readonly runId: number
  readonly name: string
  readonly url: string | null
}

/** The head's runs that wait for approval, in the order GitHub listed their suites. */
export function waitingWorkflowRuns(suites: GithubCheckSuites | undefined) {
  return nodesOf(suites ?? null).flatMap((suite) => {
    const run = suite.workflowRun
    const runId = run?.databaseId ?? null
    if (suite.app?.slug !== ACTIONS_APP || suite.conclusion !== WAITING_CONCLUSION) return []
    if (run === null || runId === null) return []
    const value: WaitingWorkflowRun = {
      runId,
      name: run.workflow.name,
      url: httpsLink(run.url),
    }
    return [value]
  })
}

/** Who a waiting run would run code from: the fork's owner, else the request's author. */
export function workflowAuthorOf(request: {
  readonly isCrossRepository?: boolean
  readonly headRepositoryOwner?: { readonly login: string } | null
  readonly author?: { readonly login: string } | null
}) {
  const owner = request.headRepositoryOwner?.login ?? null
  if (request.isCrossRepository === true && owner !== null) return owner
  return request.author?.login ?? null
}

/** A waiting run as a check: no log and no re-run until a maintainer approves it. */
export function waitingRunCheck(run: WaitingWorkflowRun, author: string | null) {
  const check: ChangeRequestCheck = {
    id: `${WORKFLOW_RUN_PREFIX}${String(run.runId)}`,
    name: run.name,
    status: 'pending',
    url: run.url,
    description: 'This workflow run waits for a maintainer to approve it.',
    hasLog: false,
    rerunnable: false,
    waitingOn: { kind: 'workflow-approval', author },
  }
  const value: GithubCheck = {
    check,
    kind: 'workflow-run',
    checkRunId: null,
    workflowRunId: run.runId,
    actions: true,
  }
  return value
}

/**
 * The rollup's state with the waiting runs it does not see: checks that passed, or none, while a run
 * waits for approval are still `pending`; failing stays failing.
 */
export function withWaitingRuns(
  state: ChangeRequestChecksState,
  checks: readonly Pick<ChangeRequestCheck, 'waitingOn'>[],
) {
  const waits = checks.some((check) => check.waitingOn !== undefined)
  const value: ChangeRequestChecksState =
    waits && (state === 'passing' || state === 'none' || state === 'unknown') ? 'pending' : state
  return value
}

/** The head's waiting runs as checks, after the rollup's. */
export function waitingRunChecks(suites: GithubCheckSuites | undefined, author: string | null) {
  return waitingWorkflowRuns(suites).map((run) => waitingRunCheck(run, author))
}
