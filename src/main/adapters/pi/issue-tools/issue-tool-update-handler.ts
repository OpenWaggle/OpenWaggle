import type { IssueTarget } from '@shared/types/issue-tracker'
import { answered, failed } from '../pull-request-tools/pull-request-tool-result'
import { authorizeIssueWrite } from './issue-tool-authorize'
import type { IssueToolEnv } from './issue-tool-handlers'
import { resolveIssueTarget } from './issue-tool-handlers'
import type { IssueUpdateParameters } from './issue-tools-parameters'

function hasAnyUpdateField(params: IssueUpdateParameters) {
  return (
    params.title !== undefined ||
    params.body !== undefined ||
    params.state !== undefined ||
    (params.addLabels?.length ?? 0) > 0 ||
    (params.removeLabels?.length ?? 0) > 0 ||
    (params.addAssignees?.length ?? 0) > 0 ||
    (params.removeAssignees?.length ?? 0) > 0
  )
}

function updateGrantKind(state: IssueUpdateParameters['state']) {
  if (state === 'closed') return 'close' as const
  if (state === 'open') return 'reopen' as const
  return 'edit' as const
}

async function applyTextAndStateUpdates(
  env: IssueToolEnv,
  target: IssueTarget,
  params: IssueUpdateParameters,
) {
  if (params.title !== undefined || params.body !== undefined) {
    const edited = await env.service((s) =>
      s.update(target, {
        ...(params.title === undefined ? {} : { title: params.title }),
        ...(params.body === undefined ? {} : { body: params.body }),
      }),
    )
    if (!edited.ok) return edited
  }
  if (params.state !== undefined) {
    const nextState = params.state
    const stateResult = await env.service((s) =>
      s.setState(target, {
        state: nextState,
        ...(params.stateReason === undefined ? {} : { stateReason: params.stateReason }),
      }),
    )
    if (!stateResult.ok) return stateResult
  }
  return null
}

async function applyLabelAndAssigneeUpdates(
  env: IssueToolEnv,
  target: IssueTarget,
  params: IssueUpdateParameters,
) {
  if (params.addLabels && params.addLabels.length > 0) {
    const labels = params.addLabels
    const added = await env.service((s) => s.setLabels(target, { labels, applied: true }))
    if (!added.ok) return added
  }
  if (params.removeLabels && params.removeLabels.length > 0) {
    const labels = params.removeLabels
    const removed = await env.service((s) => s.setLabels(target, { labels, applied: false }))
    if (!removed.ok) return removed
  }
  if (params.addAssignees && params.addAssignees.length > 0) {
    const assignees = params.addAssignees
    const added = await env.service((s) => s.setAssignees(target, { assignees, assigned: true }))
    if (!added.ok) return added
  }
  if (params.removeAssignees && params.removeAssignees.length > 0) {
    const assignees = params.removeAssignees
    const removed = await env.service((s) => s.setAssignees(target, { assignees, assigned: false }))
    if (!removed.ok) return removed
  }
  return null
}

export async function handleIssueUpdate(env: IssueToolEnv, params: IssueUpdateParameters) {
  const resolved = await resolveIssueTarget(env, params)
  if (!resolved.ok) return resolved
  if (!hasAnyUpdateField(params)) {
    return failed('invalid-target', 'Provide at least one field to update on the issue.')
  }
  const denied = await authorizeIssueWrite(env.call, {
    grant: updateGrantKind(params.state),
    tracker: resolved.target.tracker,
    resource: `${resolved.target.host}/${resolved.label}`,
    action: `update issue ${resolved.label}`,
    ...(params.title !== undefined ? { content: params.title } : {}),
  })
  if (denied !== null) return denied
  const textFailure = await applyTextAndStateUpdates(env, resolved.target, params)
  if (textFailure !== null) return textFailure
  const metaFailure = await applyLabelAndAssigneeUpdates(env, resolved.target, params)
  if (metaFailure !== null) return metaFailure
  return answered({ tracker: resolved.target.tracker, issue: resolved.label, updated: true })
}
