import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestAction,
  ChangeRequestReviewVerdict,
  ChangeRequestViewerPermissions,
} from '@shared/types/change-request-hosted'
import type { GitlabApi } from './gitlab-api-client'
import {
  mergeRequestOf,
  mergeRequestQuery,
  mergeRequestReply,
  mergeRequestVariables,
  ok,
} from './gitlab-driver-context'
import type { LaterField } from './gitlab-api-fields'
import { mergeMethodsOf, SquashRuleFields, squashRuleSelection } from './gitlab-driver-detail'

/*
 * What the glab account may do to one request, from GitLab's own `userPermissions`. GitLab names
 * no right to resolve threads on the request as a whole; resolving needs the right to update it.
 */

const PermissionsSchema = Schema.Struct({
  state: Schema.String,
  draft: Schema.Boolean,
  squashOnMerge: Schema.Boolean,
  ...SquashRuleFields,
  autoMergeEnabled: Schema.Boolean,
  sourceBranchExists: Schema.Boolean,
  userPermissions: Schema.Struct({
    canMerge: Schema.Boolean,
    canApprove: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
    createNote: Schema.Boolean,
    pushToSourceBranch: Schema.Boolean,
    removeSourceBranch: Schema.Boolean,
    updateMergeRequest: Schema.Boolean,
  }),
})

const selection = (lacking: ReadonlySet<LaterField>) =>
  `state draft squashOnMerge ${squashRuleSelection(lacking)} autoMergeEnabled sourceBranchExists
  userPermissions { canMerge canApprove createNote pushToSourceBranch removeSourceBranch updateMergeRequest }`

type Permissions = typeof PermissionsSchema.Type

function stateActions(request: Permissions) {
  const update = request.userPermissions.updateMergeRequest
  if (!update) return []
  if (request.state === 'closed') return ['reopen'] satisfies ChangeRequestAction[]
  if (request.state === 'merged') return []
  const actions: ChangeRequestAction[] = ['close', request.draft ? 'ready' : 'draft']
  return actions
}

function mergeActions(request: Permissions) {
  const open = request.state === 'opened' || request.state === 'locked'
  if (!open || !request.userPermissions.canMerge) return []
  const actions: ChangeRequestAction[] = [
    'merge',
    request.autoMergeEnabled ? 'disable-auto-merge' : 'enable-auto-merge',
  ]
  return actions
}

function branchActions(request: Permissions) {
  const actions: ChangeRequestAction[] = []
  if (request.state === 'opened' && request.userPermissions.pushToSourceBranch) {
    actions.push('update-branch')
  }
  // A branch already deleted, by GitLab's merge or by hand, has nothing left to delete.
  const deletable = request.userPermissions.removeSourceBranch && request.sourceBranchExists
  if (request.state !== 'opened' && deletable) actions.push('delete-branch')
  return actions
}

export function toPermissions(request: Permissions) {
  const { userPermissions } = request
  const verdicts: ChangeRequestReviewVerdict[] = userPermissions.createNote ? ['comment'] : []
  if (userPermissions.canApprove === true) verdicts.push('approve')
  const value: ChangeRequestViewerPermissions = {
    actions: [...mergeActions(request), ...stateActions(request), ...branchActions(request)],
    mergeMethods: userPermissions.canMerge ? mergeMethodsOf(request) : [],
    edit: userPermissions.updateMergeRequest,
    comment: userPermissions.createNote,
    resolveThreads: userPermissions.updateMergeRequest,
    reviewVerdicts: verdicts,
    requestReviewers: userPermissions.updateMergeRequest,
    labels: userPermissions.updateMergeRequest,
  }
  return value
}

const PermissionsReply = mergeRequestReply(PermissionsSchema)

export async function readPermissions(api: GitlabApi, target: ChangeRequestTarget) {
  const reply = await api.graphql({
    query: (lacking) => mergeRequestQuery(selection(lacking)),
    variables: mergeRequestVariables(target),
    schema: PermissionsReply,
  })
  if (!reply.ok) return reply
  const request = mergeRequestOf(target, reply.value)
  return request.ok ? ok(toPermissions(request.value)) : request
}
