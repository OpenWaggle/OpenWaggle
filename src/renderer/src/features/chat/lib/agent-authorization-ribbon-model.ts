import type { AgentAuthorizationScopeKey } from '@shared/types/agent-authorization-grants'
import { authorizationCapabilityLabel } from '@shared/types/agent-authorization-labels'
import {
  pullRequestApprovalChoices,
  pullRequestResourceLabel,
} from '@shared/types/pull-request-authorization'
import type {
  AgentLoopConfirmInteraction,
  AgentLoopInteraction,
  AgentLoopNoteApproval,
} from '@shared/types/agent-loop-interaction'

export type PromptInteraction = Extract<
  AgentLoopInteraction,
  { readonly kind: 'confirm' | 'select' | 'input' | 'editor' }
>

export function isPromptInteraction(
  interaction: AgentLoopInteraction,
): interaction is PromptInteraction {
  return (
    interaction.kind === 'confirm' ||
    interaction.kind === 'select' ||
    interaction.kind === 'input' ||
    interaction.kind === 'editor'
  )
}

/** An authorization request, the only kind that carries a grant key and scope choices. */
export function isAuthorizationRequest(
  interaction: AgentLoopInteraction,
): interaction is AgentLoopConfirmInteraction & {
  readonly scopeKey: AgentAuthorizationScopeKey
} {
  return (
    interaction.kind === 'confirm' &&
    interaction.purpose === 'authorization' &&
    interaction.scopeKey !== undefined
  )
}

/** A note mutation waiting for the user's approval (#622 decision 15): a question, not a grant. */
export function isNoteApprovalRequest(
  interaction: AgentLoopInteraction,
): interaction is AgentLoopConfirmInteraction & { readonly note: AgentLoopNoteApproval } {
  return interaction.kind === 'confirm' && interaction.note !== undefined
}

/**
 * The target line under the question: what is being reached, and to do what. A pull request write
 * says it in words (`Merge OpenWaggle/OpenWaggle #12 at abc1234`).
 *
 * Built from the declared grant key rather than parsed out of the message, so it names exactly what
 * a kept approval would cover.
 */
export function ribbonTargetLine(scopeKey: AgentAuthorizationScopeKey) {
  const pullRequest = pullRequestResourceLabel(scopeKey)
  if (pullRequest !== null) return pullRequest
  const capability = authorizationCapabilityLabel(scopeKey)
  return [scopeKey.resource ?? scopeKey.requester, capability].join(' · ')
}

/**
 * How many requests are waiting behind the one on screen.
 *
 * Counts every pending request, not only the ones this component renders. The counter previously
 * excluded custom interactions even though they occupy the same composer area, so it understated
 * how much was actually blocking the run.
 */
export function queuedRequestCount(interactions: readonly AgentLoopInteraction[]) {
  const blocking = interactions.filter((interaction) => interaction.kind !== 'notify')
  return Math.max(0, blocking.length - 1)
}

/** The scope choices offered behind `Allow…`, narrowest first. */
export interface AllowScopeChoice {
  readonly scope: 'session' | 'project'
  readonly label: string
}

const SESSION_CHOICE = {
  scope: 'session',
  label: 'Allow for this session',
} as const satisfies AllowScopeChoice

/**
 * A pull request write offers what the Host would keep (`pull-request-authorization.ts`): an
 * approval or a request for changes nothing, a merge this session only, and the others an "Always
 * allow" for the action in the repository, kept on this machine whatever the project.
 */
function pullRequestScopeChoices(scopeKey: AgentAuthorizationScopeKey) {
  const choices = pullRequestApprovalChoices(scopeKey)
  if (choices === null) return null
  const standing: AllowScopeChoice[] = choices.standing
    ? [{ scope: 'project', label: choices.standing.label }]
    : []
  // A merge approved for the session holds for the commit it names, not for a later push.
  const session = choices.atHead
    ? { ...SESSION_CHOICE, label: `${SESSION_CHOICE.label}, at this commit` }
    : SESSION_CHOICE
  return choices.session ? [session, ...standing] : standing
}

/**
 * `projectName` is null for a Session with no project, such as a Chat (ADR 0076): the Host keeps a
 * project approval there for the Session alone, so only the session choice is offered. An empty
 * list means "Allow once" is the only choice.
 */
export function allowScopeChoices(
  scopeKey: AgentAuthorizationScopeKey,
  projectName: string | null,
) {
  const pullRequest = pullRequestScopeChoices(scopeKey)
  if (pullRequest) return pullRequest satisfies readonly AllowScopeChoice[]
  if (projectName === null) return [SESSION_CHOICE] satisfies readonly AllowScopeChoice[]
  const target = scopeKey.resource ?? scopeKey.requester
  return [
    SESSION_CHOICE,
    {
      scope: 'project',
      // Names the exact requester, capability and destination, so a standing approval can never be
      // given without seeing what it covers.
      label: `Always allow ${target} for ${scopeKey.requester} in ${projectName}`,
    },
  ] satisfies readonly AllowScopeChoice[]
}
