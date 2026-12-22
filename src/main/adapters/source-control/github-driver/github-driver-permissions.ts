import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestAction,
  ChangeRequestReviewVerdict,
  ChangeRequestViewerPermissions,
} from '@shared/types/change-request-hosted'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { allowedMergeMethods } from './github-driver-detail'
import { canWrite } from './github-driver-merge-availability'
import { pullRequestOf, pullRequestQuery, pullRequestReply } from './github-driver-reads'

/*
 * What the viewer may do to one pull request, from the viewer's role in the repository and what
 * GitHub says about this request. GitHub refuses whatever this gets wrong, so it errs open where
 * GitHub's rules are subtle (a triager closing someone's request) rather than hiding an action.
 */

const TRIAGE = 'TRIAGE'

function permissionsSelection(cloud: boolean) {
  return `
    state isDraft locked viewerCanUpdate viewerDidAuthor ${cloud ? 'viewerCanUpdateBranch' : ''}
    headRef { id }
    headRepository { viewerPermission }
    autoMergeRequest { mergeMethod }
    repository {
      viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed
    }`
}

const PermissionsReply = pullRequestReply(
  Schema.Struct({
    state: Schema.String,
    isDraft: Schema.Boolean,
    locked: Schema.Boolean,
    viewerCanUpdate: Schema.Boolean,
    viewerDidAuthor: Schema.Boolean,
    viewerCanUpdateBranch: Schema.optionalKey(Schema.Boolean),
    headRef: Schema.NullOr(Schema.Struct({ id: Schema.String })),
    headRepository: Schema.NullOr(
      Schema.Struct({ viewerPermission: Schema.NullOr(Schema.String) }),
    ),
    autoMergeRequest: Schema.NullOr(Schema.Struct({ mergeMethod: Schema.NullOr(Schema.String) })),
    repository: Schema.Struct({
      viewerPermission: Schema.NullOr(Schema.String),
      mergeCommitAllowed: Schema.Boolean,
      squashMergeAllowed: Schema.Boolean,
      rebaseMergeAllowed: Schema.Boolean,
      autoMergeAllowed: Schema.Boolean,
    }),
  }),
)
type GithubPermissions = NonNullable<
  NonNullable<SchemaType<typeof PermissionsReply>['repository']>['pullRequest']
>

function autoMergeActions(read: GithubPermissions, write: boolean) {
  const actions: ChangeRequestAction[] = []
  if (read.autoMergeRequest === null && write && read.repository.autoMergeAllowed) {
    actions.push('enable-auto-merge')
  }
  if (read.autoMergeRequest !== null && (write || read.viewerDidAuthor)) {
    actions.push('disable-auto-merge')
  }
  return actions
}

function openActions(read: GithubPermissions, write: boolean, triage: boolean) {
  const author = read.viewerDidAuthor
  const actions: ChangeRequestAction[] = []
  if (write) actions.push('merge')
  if (write || author) actions.push(read.isDraft ? 'ready' : 'draft')
  if (triage || author) actions.push('close')
  if (read.viewerCanUpdateBranch ?? (write || read.viewerCanUpdate)) actions.push('update-branch')
  return [...actions, ...autoMergeActions(read, write)]
}

function stateActions(read: GithubPermissions, write: boolean, triage: boolean) {
  if (read.state === 'OPEN') return openActions(read, write, triage)
  const actions: ChangeRequestAction[] = []
  if (read.state === 'CLOSED' && (triage || read.viewerDidAuthor)) actions.push('reopen')
  if (read.headRef !== null && canWrite(read.headRepository?.viewerPermission ?? null)) {
    actions.push('delete-branch')
  }
  return actions
}

export function toPermissions(read: GithubPermissions) {
  const write = canWrite(read.repository.viewerPermission)
  const triage = write || read.repository.viewerPermission === TRIAGE
  // GitHub refuses an author's own approval or request for changes.
  const reviewVerdicts: readonly ChangeRequestReviewVerdict[] = read.viewerDidAuthor
    ? ['comment']
    : ['comment', 'approve', 'request-changes']
  const permissions: ChangeRequestViewerPermissions = {
    actions: stateActions(read, write, triage),
    mergeMethods: write ? allowedMergeMethods(read.repository) : [],
    edit: read.viewerCanUpdate,
    comment: !read.locked || write,
    resolveThreads: write || read.viewerDidAuthor,
    reviewVerdicts,
    requestReviewers: triage,
    labels: triage,
  }
  return permissions
}

/**
 * Read from GitHub on every call: the client keeps no GraphQL answer. The change-request service
 * above it caches this section for 10 s and drops it on any write through the service.
 */
export async function readPermissions(session: GithubSession, target: ChangeRequestTarget) {
  const reply = await session.query({
    name: 'PullRequestPermissions',
    query: pullRequestQuery(
      'PullRequestPermissions',
      '$number: Int!',
      permissionsSelection(session.cloud),
    ),
    variables: { ...repoVariables(target.repository), number: target.number },
    schema: PermissionsReply,
  })
  if (!reply.ok) return reply
  const read = pullRequestOf(session, target, reply.value)
  return read.ok ? ok(toPermissions(read.value)) : read
}
