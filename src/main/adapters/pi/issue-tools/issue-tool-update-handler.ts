import type { IssueOutcome, IssueTarget } from '@shared/types/issue-tracker'
import { answered, failed } from '../pull-request-tools/pull-request-tool-result'
import { authorizeIssueWrite, type IssueWriteApproval } from './issue-tool-authorize'
import type { IssueToolEnv } from './issue-tool-handlers'
import { resolveIssueTarget } from './issue-tool-handlers'
import type { IssueUpdateParameters } from './issue-tools-parameters'

interface IssueChange {
  readonly name: string
  readonly grant: IssueWriteApproval['grant']
  readonly describe: string
  readonly content?: string
  readonly run: (env: IssueToolEnv, target: IssueTarget) => Promise<IssueOutcome<unknown>>
}

function buildFieldChange(params: IssueUpdateParameters) {
  if (params.title === undefined && params.body === undefined) return null
  const parts = [
    ...(params.title === undefined ? [] : [`set the title to "${params.title}"`]),
    ...(params.body === undefined ? [] : ['replace the body with the text below']),
  ]
  const change: IssueChange = {
    name: 'fields',
    grant: 'edit',
    describe: parts.join(', '),
    ...(params.body === undefined ? {} : { content: params.body }),
    run: (env, target) =>
      env.service((s) =>
        s.update(target, {
          ...(params.title === undefined ? {} : { title: params.title }),
          ...(params.body === undefined ? {} : { body: params.body }),
        }),
      ),
  }
  return change
}

function buildLabelChanges(params: IssueUpdateParameters) {
  const changes: IssueChange[] = []
  for (const [labels, applied] of [
    [params.addLabels, true],
    [params.removeLabels, false],
  ] as const) {
    if (labels === undefined || labels.length === 0) continue
    changes.push({
      name: applied ? 'addLabels' : 'removeLabels',
      grant: 'labels',
      describe: `${applied ? 'add' : 'remove'} labels ${labels.join(', ')}`,
      run: (env, target) => env.service((s) => s.setLabels(target, { labels, applied })),
    })
  }
  return changes
}

function buildAssigneeChanges(params: IssueUpdateParameters) {
  const changes: IssueChange[] = []
  for (const [assignees, assigned] of [
    [params.addAssignees, true],
    [params.removeAssignees, false],
  ] as const) {
    if (assignees === undefined || assignees.length === 0) continue
    changes.push({
      name: assigned ? 'addAssignees' : 'removeAssignees',
      grant: 'assignees',
      describe: `${assigned ? 'add' : 'remove'} assignees ${assignees.join(', ')}`,
      run: (env, target) => env.service((s) => s.setAssignees(target, { assignees, assigned })),
    })
  }
  return changes
}

function buildStateChange(params: IssueUpdateParameters) {
  if (params.state === undefined) return null
  const nextState = params.state
  const grant = nextState === 'closed' ? ('close' as const) : ('reopen' as const)
  const reasonSuffix = params.stateReason ? ` (${params.stateReason})` : ''
  const change: IssueChange = {
    name: 'state',
    grant,
    describe: `${grant}${reasonSuffix}`,
    run: (env, target) =>
      env.service((s) =>
        s.setState(target, {
          state: nextState,
          ...(params.stateReason === undefined ? {} : { stateReason: params.stateReason }),
        }),
      ),
  }
  return change
}

function buildApprovalWrites(target: IssueTarget, label: string, changes: readonly IssueChange[]) {
  const resource = `${target.host}/${label}`
  const grants = [...new Set(changes.map((change) => change.grant))]
  const writes: readonly IssueWriteApproval[] = grants.map((grant) => {
    const group = changes.filter((change) => change.grant === grant)
    const described = group.map((change) => change.describe).join('; ')
    const content = group.find((change) => change.content !== undefined)?.content
    return {
      grant,
      tracker: target.tracker,
      resource,
      action: `update issue ${label}: ${described}`,
      ...(content === undefined ? {} : { content }),
    }
  })
  return writes
}

export async function handleIssueUpdate(env: IssueToolEnv, params: IssueUpdateParameters) {
  const fieldChange = buildFieldChange(params)
  const stateChange = buildStateChange(params)
  const changes: IssueChange[] = [
    ...(fieldChange === null ? [] : [fieldChange]),
    ...buildLabelChanges(params),
    ...buildAssigneeChanges(params),
    ...(stateChange === null ? [] : [stateChange]),
  ]
  if (changes.length === 0) {
    return failed('invalid-target', 'Provide at least one field to update on the issue.')
  }
  const resolved = await resolveIssueTarget(env, params)
  if (!resolved.ok) return resolved
  // Authorize every distinct grant before applying any mutation so a close grant never covers edits.
  for (const write of buildApprovalWrites(resolved.target, resolved.label, changes)) {
    const denied = await authorizeIssueWrite(env.call, write)
    if (denied !== null) return denied
  }
  const applied: string[] = []
  const notices: string[] = []
  for (const change of changes) {
    const outcome = await change.run(env, resolved.target)
    if (!outcome.ok) {
      if (applied.length === 0) return outcome
      const notice = notices.length > 0 ? [...new Set(notices)].join(' ') : undefined
      return answered({
        tracker: resolved.target.tracker,
        issue: resolved.label,
        applied,
        failed: change.name,
        error: outcome.message,
        code: outcome.code,
        ...(notice === undefined ? {} : { notice }),
      })
    }
    applied.push(change.name)
    if (outcome.notice !== undefined) notices.push(outcome.notice)
  }
  const notice = notices.length > 0 ? [...new Set(notices)].join(' ') : undefined
  return answered({
    tracker: resolved.target.tracker,
    issue: resolved.label,
    updated: true,
    applied,
    ...(notice === undefined ? {} : { notice }),
  })
}
