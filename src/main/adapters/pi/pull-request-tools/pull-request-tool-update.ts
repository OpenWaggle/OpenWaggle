import type { ChangeRequestReviewersInput } from '@shared/types/change-request-conversation'
import type {
  ChangeRequestCapabilities,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestService } from '../../../services/source-control/change-request-service'
import {
  approvalLabel,
  authorizePullRequestWrite,
  requestWrite,
} from './pull-request-tool-authorize'
import { unsupportedWrite } from './pull-request-tool-capabilities'
import type { PullRequestToolEnv, ResolvedPullRequest } from './pull-request-tool-context'
import { answered, failed } from './pull-request-tool-result'
import { resolvePullRequest } from './pull-request-tool-target'
import type { PullRequestUpdateParameters } from './pull-request-tools-parameters'

/*
 * `pull_request_update`: the changes one call asks for, as far as the provider's driver goes.
 * Every change is checked against the driver first and allowed by the user before any is made;
 * they are made in order and the first failure stops the rest.
 */

interface Change {
  readonly name: string
  readonly grant: 'edit' | 'close' | 'reopen'
  readonly offered: (capabilities: ChangeRequestCapabilities) => boolean
  /** Completes "OpenWaggle cannot … on <host>". */
  readonly operation: string
  /** What the person reads: each new value, so an approval shows what it allows. */
  readonly describe: string
  /** A long new value (the body), shown below the action cut to a preview. */
  readonly content?: string
  readonly run: (
    env: PullRequestToolEnv,
    target: ChangeRequestTarget,
  ) => Promise<ChangeRequestOutcome<unknown>>
}

type Service = <T>(
  run: (service: ChangeRequestService) => Promise<ChangeRequestOutcome<T>>,
) => Promise<ChangeRequestOutcome<T>>

const has =
  (action: 'ready' | 'draft' | 'close' | 'reopen') => (capabilities: ChangeRequestCapabilities) =>
    capabilities.actions.includes(action)

/** Reviewer logins (or `org/team`) as the host's ids, read from its candidates. */
async function reviewerIds(
  service: Service,
  target: ChangeRequestTarget,
  logins: readonly string[],
) {
  const reviewers: ChangeRequestReviewersInput['reviewers'][number][] = []
  for (const login of logins) {
    const query = login.split('/').at(-1) ?? login
    const candidates = await service((each) => each.reviewerCandidates(target, query))
    if (!candidates.ok) return candidates
    const wanted = login.toLowerCase()
    const match = candidates.value.candidates.find(
      (candidate) =>
        candidate.login.toLowerCase() === wanted || candidate.id.toLowerCase() === wanted,
    )
    if (!match) return failed('not-found', `"${login}" cannot review this request.`)
    reviewers.push({ id: match.id, kind: match.kind })
  }
  return { ok: true as const, value: reviewers }
}

/** The title, body and base edits, shown with their new values; null when there are none. */
function fieldsChange(params: PullRequestUpdateParameters) {
  const fields = {
    ...(params.title === undefined ? {} : { title: params.title }),
    ...(params.body === undefined ? {} : { body: params.body }),
    ...(params.base === undefined ? {} : { baseRef: params.base }),
  }
  if (Object.keys(fields).length === 0) return null
  const change: Change = {
    name: 'fields',
    grant: 'edit',
    // A host may edit a title and a description but keep the base (TanStack Source).
    offered: (capabilities) =>
      capabilities.edit && (params.base === undefined || capabilities.editBase),
    operation:
      params.base === undefined
        ? 'edit change requests'
        : 'move change requests to another base branch',
    describe: [
      ...(params.title === undefined ? [] : [`set the title to "${params.title}"`]),
      ...(params.base === undefined ? [] : [`set the base to ${params.base}`]),
      ...(params.body === undefined ? [] : ['replace the body with the text below']),
    ].join(', '),
    ...(params.body === undefined ? {} : { content: params.body }),
    run: (env, target) => env.service((service) => service.update(target, fields)),
  }
  return change
}

function editChanges(params: PullRequestUpdateParameters) {
  const changes: Change[] = []
  const fields = fieldsChange(params)
  if (fields) changes.push(fields)
  for (const [labels, applied] of [
    [params.addLabels, true],
    [params.removeLabels, false],
  ] as const) {
    if (labels === undefined || labels.length === 0) continue
    changes.push({
      name: applied ? 'addLabels' : 'removeLabels',
      grant: 'edit',
      offered: (capabilities) => capabilities.labels,
      operation: 'set labels',
      describe: `${applied ? 'add' : 'remove'} labels ${labels.join(', ')}`,
      run: (env, target) =>
        env.service((service) => service.setLabels(target, { labels, applied })),
    })
  }
  for (const [logins, requested] of [
    [params.addReviewers, true],
    [params.removeReviewers, false],
  ] as const) {
    if (logins === undefined || logins.length === 0) continue
    changes.push({
      name: requested ? 'addReviewers' : 'removeReviewers',
      grant: 'edit',
      offered: (capabilities) => capabilities.reviewers,
      operation: 'request reviewers',
      describe: `${requested ? 'request' : 'remove'} reviewers ${logins.join(', ')}`,
      run: async (env, target) => {
        const reviewers = await reviewerIds(env.service, target, logins)
        if (!reviewers.ok) return reviewers
        return env.service((service) =>
          service.setReviewers(target, { reviewers: reviewers.value, requested }),
        )
      },
    })
  }
  return changes
}

function lifecycleChanges(params: PullRequestUpdateParameters) {
  const changes: Change[] = []
  if (params.draft !== undefined) {
    const action = params.draft ? 'draft' : 'ready'
    changes.push({
      name: 'draft',
      grant: 'edit',
      offered: has(action),
      operation:
        action === 'draft' ? 'turn change requests back into drafts' : 'mark change requests ready',
      describe: action === 'draft' ? 'turn it back into a draft' : 'mark it ready for review',
      run: (env, target) => env.service((service) => service.runAction(target, { action })),
    })
  }
  if (params.state !== undefined) {
    const action = params.state === 'closed' ? 'close' : 'reopen'
    changes.push({
      name: 'state',
      grant: action,
      offered: has(action),
      operation: `${action} change requests`,
      describe: action,
      run: (env, target) => env.service((service) => service.runAction(target, { action })),
    })
  }
  return changes
}

/** One request to the user per grant the changes need. */
function writesFor(request: ResolvedPullRequest, changes: readonly Change[]) {
  const grants = [...new Set(changes.map((change) => change.grant))]
  return grants.map((grant) => {
    const granted = changes.filter((change) => change.grant === grant)
    const described = granted.map((change) => change.describe)
    const content = granted.find((change) => change.content !== undefined)?.content
    return requestWrite(
      request,
      grant,
      `change ${approvalLabel(request)}: ${described.join('; ')}`,
      content,
    )
  })
}

export async function updatePullRequest(
  env: PullRequestToolEnv,
  params: PullRequestUpdateParameters,
) {
  const changes = [...editChanges(params), ...lifecycleChanges(params)]
  if (changes.length === 0) {
    return failed('invalid-target', 'Nothing to change: give at least one of the fields to update.')
  }
  const request = await resolvePullRequest(env, params)
  if (!request.ok) return request
  const { target, label } = request.value
  for (const change of changes) {
    const missing = await unsupportedWrite(env, target.repository, change.offered, change.operation)
    if (missing) return missing
  }
  for (const write of writesFor(request.value, changes)) {
    const refused = await authorizePullRequestWrite(env.call, write)
    if (refused) return refused
  }
  const applied: string[] = []
  for (const change of changes) {
    const outcome = await change.run(env, target)
    if (!outcome.ok) {
      if (applied.length === 0) return outcome
      return answered({
        request: label,
        provider: target.repository.provider,
        applied,
        failed: change.name,
        error: outcome.message,
        code: outcome.code,
      })
    }
    applied.push(change.name)
  }
  return answered({ request: label, provider: target.repository.provider, applied })
}
