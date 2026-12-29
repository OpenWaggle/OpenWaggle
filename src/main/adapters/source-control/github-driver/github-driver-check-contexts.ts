import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestCheckStatus } from '@shared/types/change-request'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { httpsLink } from '../change-request-driver-support'

/*
 * The head commit's check runs and commit statuses, as GitHub's status rollup lists them. A check
 * run is named by its database id, which is also its Actions job id; a commit status by its
 * context, the one name GitHub keeps for it across updates. Both stay the same for one head.
 */

const CHECK_RUN_PREFIX = 'check-run:'
const STATUS_PREFIX = 'status:'
const ACTIONS_APP = 'github-actions'

/**
 * `isRequired` and `pendingDeploymentRequest` are asked for on github.com and `*.ghe.com` only:
 * an Enterprise Server that lacks one would refuse the whole query. The query must declare
 * `$number`.
 */
export function checkContextSelection(cloud: boolean) {
  const required = cloud ? 'isRequired(pullRequestNumber: $number)' : ''
  const deployment = cloud
    ? 'pendingDeploymentRequest { environment { name } reviewers { totalCount } }'
    : ''
  return `
    __typename
    ... on CheckRun {
      databaseId name status conclusion detailsUrl startedAt completedAt title ${required}
      ${deployment}
      checkSuite { app { slug } workflowRun { databaseId workflow { name } } }
    }
    ... on StatusContext { context state targetUrl description createdAt ${required} }`
}

const nullableString = Schema.optionalKey(Schema.NullOr(Schema.String))

export const CheckContextSchema = Schema.Struct({
  __typename: Schema.String,
  databaseId: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  name: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.String),
  conclusion: nullableString,
  detailsUrl: nullableString,
  startedAt: nullableString,
  completedAt: nullableString,
  title: nullableString,
  isRequired: Schema.optionalKey(Schema.Boolean),
  pendingDeploymentRequest: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        environment: Schema.NullOr(Schema.Struct({ name: Schema.String })),
        reviewers: Schema.NullOr(Schema.Struct({ totalCount: Schema.Number })),
      }),
    ),
  ),
  checkSuite: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        app: Schema.NullOr(Schema.Struct({ slug: Schema.String })),
        workflowRun: Schema.NullOr(
          Schema.Struct({
            databaseId: Schema.NullOr(Schema.Number),
            workflow: Schema.Struct({ name: Schema.String }),
          }),
        ),
      }),
    ),
  ),
  context: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
  targetUrl: nullableString,
  description: nullableString,
  createdAt: nullableString,
})
export type GithubCheckContext = SchemaType<typeof CheckContextSchema>

/** One check with what re-runs and logs need beside the contract's fields. */
export interface GithubCheck {
  readonly check: ChangeRequestCheck
  /** `workflow-run`: a run that waits for approval and has no check run yet (github-driver-workflow-runs.ts). */
  readonly kind: 'check-run' | 'status' | 'workflow-run'
  /** The check run's id, which for GitHub Actions is also the job's id. */
  readonly checkRunId: number | null
  /** The Actions workflow run, when GitHub Actions ran the check. */
  readonly workflowRunId: number | null
  readonly actions: boolean
}

const PENDING_STATES = new Set(['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED'])

const CONCLUSIONS: ReadonlyMap<string, ChangeRequestCheckStatus> = new Map([
  ['SUCCESS', 'passed'],
  ['SKIPPED', 'skipped'],
  ['NEUTRAL', 'skipped'],
  ['CANCELLED', 'cancelled'],
  ['FAILURE', 'failed'],
  ['TIMED_OUT', 'failed'],
  // An app asking for action on its own page (`detailsUrl`), not a workflow run waiting for a
  // maintainer's approval: that run has no check run (github-driver-workflow-runs.ts).
  ['ACTION_REQUIRED', 'failed'],
  ['STARTUP_FAILURE', 'failed'],
  ['STALE', 'failed'],
])

const STATUS_STATES: ReadonlyMap<string, ChangeRequestCheckStatus> = new Map([
  ['SUCCESS', 'passed'],
  ['PENDING', 'pending'],
  ['EXPECTED', 'pending'],
  ['FAILURE', 'failed'],
  ['ERROR', 'failed'],
])

function checkRunStatus(context: GithubCheckContext) {
  const status: ChangeRequestCheckStatus = PENDING_STATES.has(context.status ?? '')
    ? 'pending'
    : (CONCLUSIONS.get(context.conclusion ?? '') ?? 'unknown')
  return status
}

/**
 * A job GitHub holds for a reviewer of its deployment environment: `WAITING` with reviewers. A
 * `WAITING` job with none waits on the environment's timer, which ends on its own, so it runs.
 */
function environmentReview(context: GithubCheckContext) {
  const request = context.pendingDeploymentRequest ?? null
  if (context.status !== 'WAITING' || request === null) return {}
  if ((request.reviewers?.totalCount ?? 0) === 0) return {}
  return {
    waitingOn: {
      kind: 'environment-review' as const,
      environment: request.environment?.name ?? null,
    },
  }
}

function optionalText(key: string, value: string | null | undefined) {
  return value === null || value === undefined || value === '' ? {} : { [key]: value }
}

/**
 * Whether GitHub Actions ran a check run, and its workflow run's id: its log and re-run are
 * Actions' (github-driver-checks.ts, github-driver-rerun.ts).
 */
function actionsOf(context: GithubCheckContext) {
  const suite = context.checkSuite ?? null
  return {
    actions: suite?.app?.slug === ACTIONS_APP,
    workflowRunId: suite?.workflowRun?.databaseId ?? null,
  }
}

function fromCheckRun(context: GithubCheckContext) {
  if (context.databaseId === undefined || context.databaseId === null) return null
  const workflow = context.checkSuite?.workflowRun ?? null
  const name = context.name ?? `Check ${context.databaseId}`
  const { actions, workflowRunId } = actionsOf(context)
  const check: ChangeRequestCheck = {
    id: `${CHECK_RUN_PREFIX}${context.databaseId}`,
    name: workflow === null ? name : `${workflow.workflow.name} / ${name}`,
    status: checkRunStatus(context),
    url: httpsLink(context.detailsUrl),
    ...(context.isRequired === undefined ? {} : { required: context.isRequired }),
    ...optionalText('description', context.title),
    ...optionalText('startedAt', context.startedAt),
    ...optionalText('completedAt', context.completedAt),
    ...environmentReview(context),
    hasLog: actions,
    rerunnable: actions && workflowRunId !== null,
  }
  const value: GithubCheck = {
    check,
    kind: 'check-run',
    checkRunId: context.databaseId,
    workflowRunId,
    actions,
  }
  return value
}

function fromStatus(context: GithubCheckContext) {
  if (context.context === undefined) return null
  const check: ChangeRequestCheck = {
    id: `${STATUS_PREFIX}${context.context}`,
    name: context.context,
    status: STATUS_STATES.get(context.state ?? '') ?? 'unknown',
    url: httpsLink(context.targetUrl),
    ...(context.isRequired === undefined ? {} : { required: context.isRequired }),
    ...optionalText('description', context.description),
    ...optionalText('startedAt', context.createdAt),
    // An outside service set it: its log and re-run are on that service's page.
    hasLog: false,
    rerunnable: false,
  }
  const value: GithubCheck = {
    check,
    kind: 'status',
    checkRunId: null,
    workflowRunId: null,
    actions: false,
  }
  return value
}

/** The checks of a rollup; a context of a type GitHub adds later is left out. */
export function toGithubChecks(contexts: readonly GithubCheckContext[]) {
  return contexts.flatMap((context) => {
    const check = context.__typename === 'CheckRun' ? fromCheckRun(context) : fromStatus(context)
    return check === null ? [] : [check]
  })
}
