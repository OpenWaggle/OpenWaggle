import {
  AGENT_AUTHORIZATION_CAPABILITY_LABELS,
  type AgentAuthorizationScopeKey,
} from './agent-authorization-grants'
import { PULL_REQUEST_REQUESTER_ID } from './pull-request-authorization'

/**
 * What a grant lets the agent do, as the approval card and Settings name it. A pull request write
 * is asked under `actions.execute`, which other requesters use to run a project action, so the
 * label follows the requester: every grant the pull request tools ask for changes a pull request.
 * Without this a kept approval to comment on a pull request read "Run project actions".
 */
export function authorizationCapabilityLabel(
  key: Pick<AgentAuthorizationScopeKey, 'requesterId' | 'capability'>,
) {
  return key.requesterId === PULL_REQUEST_REQUESTER_ID
    ? 'Change a pull request'
    : AGENT_AUTHORIZATION_CAPABILITY_LABELS[key.capability]
}
