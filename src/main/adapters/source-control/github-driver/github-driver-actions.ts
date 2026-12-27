import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestMergeMethod } from '@shared/types/change-request'
import type {
  ChangeRequestActionInput,
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestDetail,
  ChangeRequestUpdateMethod,
} from '@shared/types/change-request-hosted'
import type { GithubJsonValue } from '../github-api/github-api-graphql'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { driverFailure } from '../change-request-driver-support'
import { Ack } from './github-driver-mutation'
import {
  pullRequestOf,
  pullRequestQuery,
  pullRequestReply,
  readDetail,
} from './github-driver-reads'

/*
 * Lifecycle actions. Each reads the pull request's id and head first; a merge pinned to a head
 * that has moved is refused before GitHub is asked, and GitHub's own refusal of a moved head
 * (it can move between the two calls) answers `head-moved` too. A mutation selects only the
 * request's id, so an answer GitHub sends after applying it always decodes; the detail is read
 * again afterwards, and when that read fails the action still answers success, with no detail.
 */

/** Characters of a commit id a sentence shows. */
const SHORT_SHA = 7

const GRAPHQL_MERGE_METHOD: Readonly<Record<ChangeRequestMergeMethod, string>> = {
  merge: 'MERGE',
  squash: 'SQUASH',
  rebase: 'REBASE',
}

const GRAPHQL_UPDATE_METHOD: Readonly<Record<ChangeRequestUpdateMethod, string>> = {
  merge: 'MERGE',
  rebase: 'REBASE',
}

/** GitHub's words when an `expectedHeadOid` no longer matches. */
const HEAD_MOVED = /head branch was modified|expected head|head (?:sha|oid)\b.*(?:match|changed)/iu

const ActionStateReply = pullRequestReply(
  Schema.Struct({
    id: Schema.String,
    state: Schema.String,
    headRefOid: Schema.NullOr(Schema.String),
    headRef: Schema.NullOr(
      Schema.Struct({
        id: Schema.String,
        target: Schema.optionalKey(Schema.NullOr(Schema.Struct({ oid: Schema.String }))),
      }),
    ),
  }),
)
type ActionState = NonNullable<
  NonNullable<SchemaType<typeof ActionStateReply>['repository']>['pullRequest']
>

interface ActionMutation {
  readonly field: string
  /** Declarations beside `$id`, with a leading comma. */
  readonly declarations: string
  /** Input fields beside `pullRequestId`, with a leading comma. */
  readonly input: string
  readonly variables: Readonly<Record<string, GithubJsonValue>>
}

function headMoved(expected: string, current: string | null) {
  return driverFailure(
    'head-moved',
    `The pull request's head moved from ${expected.slice(0, SHORT_SHA)} to ${current?.slice(0, SHORT_SHA) ?? 'an unknown commit'} since it was read. Review the new commits and try again.`,
  )
}

function plain(field: string) {
  const mutation: ActionMutation = { field, declarations: '', input: '', variables: {} }
  return mutation
}

function pinnedMerge(field: string, method: ChangeRequestMergeMethod, head: string) {
  const mutation: ActionMutation = {
    field,
    declarations: ', $method: PullRequestMergeMethod!, $head: GitObjectID!',
    input: ', mergeMethod: $method, expectedHeadOid: $head',
    variables: { method: GRAPHQL_MERGE_METHOD[method], head },
  }
  return mutation
}

type PlainAction = Exclude<
  ChangeRequestActionInput['action'],
  'merge' | 'enable-auto-merge' | 'update-branch' | 'delete-branch'
>

const PLAIN_ACTIONS: Readonly<Record<PlainAction, string>> = {
  ready: 'markPullRequestReadyForReview',
  draft: 'convertPullRequestToDraft',
  close: 'closePullRequest',
  reopen: 'reopenPullRequest',
  'disable-auto-merge': 'disablePullRequestAutoMerge',
}

function updateBranch(method: ChangeRequestUpdateMethod | undefined, current: string | null) {
  const update = method === undefined ? null : GRAPHQL_UPDATE_METHOD[method]
  const mutation: ActionMutation = {
    field: 'updatePullRequestBranch',
    declarations: `${current === null ? '' : ', $head: GitObjectID!'}${update === null ? '' : ', $updateMethod: PullRequestBranchUpdateMethod!'}`,
    input: `${current === null ? '' : ', expectedHeadOid: $head'}${update === null ? '' : ', updateMethod: $updateMethod'}`,
    variables: {
      ...(current === null ? {} : { head: current }),
      ...(update === null ? {} : { updateMethod: update }),
    },
  }
  return mutation
}

/** The mutation for `input`, or why it is refused before GitHub is asked. */
function actionMutation(input: ChangeRequestActionInput, state: ActionState) {
  const current = state.headRefOid
  if (input.action === 'merge') {
    return input.expectedHeadCommit === current
      ? pinnedMerge('mergePullRequest', input.method, input.expectedHeadCommit)
      : headMoved(input.expectedHeadCommit, current)
  }
  if (input.action === 'enable-auto-merge') {
    return input.expectedHeadCommit === current
      ? pinnedMerge('enablePullRequestAutoMerge', input.method, input.expectedHeadCommit)
      : headMoved(input.expectedHeadCommit, current)
  }
  if (input.action === 'update-branch') return updateBranch(input.method, current)
  // `runAction` deletes a branch through its ref and never gets here with it.
  if (input.action === 'delete-branch') {
    return driverFailure('unknown', 'A branch is deleted by its ref.')
  }
  return plain(PLAIN_ACTIONS[input.action])
}

/** A refusal GitHub gave for a moved head reads as `head-moved`. */
function settleRefusal(failure: ChangeRequestFailure, expected: string | null) {
  if (failure.code !== 'rejected' || !HEAD_MOVED.test(failure.message)) return failure
  return expected === null
    ? driverFailure('head-moved', `${failure.message} Review the new commits and try again.`)
    : headMoved(expected, null)
}

/** The request's detail after a write GitHub applied, or null when it cannot be read now. */
async function detailAfterWrite(session: GithubSession, target: ChangeRequestTarget) {
  const detail = await readDetail(session, target)
  const outcome: ChangeRequestOutcome<ChangeRequestDetail | null> = ok(
    detail.ok ? detail.value : null,
  )
  return outcome
}

async function runPullRequestMutation(
  session: GithubSession,
  target: ChangeRequestTarget,
  state: ActionState,
  mutation: ActionMutation,
) {
  const payload = Schema.Struct({
    pullRequest: Schema.NullOr(Schema.Struct({ id: Schema.String })),
  })
  const reply = await session.mutate({
    name: 'PullRequestAction',
    query: `mutation PullRequestAction($id: ID!${mutation.declarations}) {
      ${mutation.field}(input: { pullRequestId: $id${mutation.input} }) { pullRequest { id } }
    }`,
    variables: { id: state.id, ...mutation.variables },
    schema: Schema.Struct({ [mutation.field]: payload }),
  })
  if (!reply.ok) return reply
  return detailAfterWrite(session, target)
}

/**
 * Deletes the head branch of a closed or merged pull request, then reads the request again. A
 * closed request's head stops following its branch, so a branch whose commit is not the head has
 * commits pushed after the request closed, and is kept. GitHub's `deleteRef` takes no expected
 * commit, so this is a check just before the write, not part of it (ADR 0108).
 */
async function deleteBranch(
  session: GithubSession,
  target: ChangeRequestTarget,
  state: ActionState,
) {
  if (state.state === 'OPEN') {
    return driverFailure('rejected', 'Close or merge the pull request before deleting its branch.')
  }
  if (state.headRef === null) {
    return driverFailure('not-found', "The pull request's branch is already deleted.")
  }
  const branchCommit = state.headRef.target?.oid ?? null
  if (branchCommit === null || branchCommit !== state.headRefOid) {
    return driverFailure('head-moved', 'The branch has commits this pull request does not have.')
  }
  const reply = await session.mutate({
    name: 'DeleteBranch',
    query:
      'mutation DeleteBranch($ref: ID!) { deleteRef(input: { refId: $ref }) { clientMutationId } }',
    variables: { ref: state.headRef.id },
    schema: Schema.Struct({ deleteRef: Ack }),
  })
  if (!reply.ok) return reply
  return detailAfterWrite(session, target)
}

export async function runAction(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestActionInput,
) {
  const reply = await session.query({
    name: 'PullRequestActionState',
    query: pullRequestQuery(
      'PullRequestActionState',
      '$number: Int!',
      'id state headRefOid headRef { id target { oid } }',
    ),
    variables: { ...repoVariables(target.repository), number: target.number },
    schema: ActionStateReply,
  })
  if (!reply.ok) return reply
  const state = pullRequestOf(session, target, reply.value)
  if (!state.ok) return state
  if (input.action === 'delete-branch') return deleteBranch(session, target, state.value)
  const mutation = actionMutation(input, state.value)
  if ('ok' in mutation) return mutation
  const result = await runPullRequestMutation(session, target, state.value, mutation)
  if (result.ok) return result
  const expected =
    input.action === 'merge' || input.action === 'enable-auto-merge'
      ? input.expectedHeadCommit
      : input.action === 'update-branch'
        ? state.value.headRefOid
        : null
  return settleRefusal(result, expected)
}
