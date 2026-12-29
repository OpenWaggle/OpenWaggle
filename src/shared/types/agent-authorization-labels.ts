import {
  AGENT_AUTHORIZATION_CAPABILITY_LABELS,
  type AgentAuthorizationScopeKey,
  ISSUE_REQUESTER_ID,
} from './agent-authorization-grants'
import { PULL_REQUEST_REQUESTER_ID, pullRequestCapabilityLabel } from './pull-request-authorization'

/**
 * What a grant lets the agent do, as the approval card and Settings name it. Pull request and
 * issue writes are asked under `actions.execute`, which other requesters use to run a project
 * action, so the label follows the requester.
 */
export function authorizationCapabilityLabel(
  key: Pick<AgentAuthorizationScopeKey, 'requester' | 'requesterId' | 'capability'>,
) {
  if (key.requesterId === PULL_REQUEST_REQUESTER_ID) {
    return pullRequestCapabilityLabel(key.requester)
  }
  if (key.requesterId === ISSUE_REQUESTER_ID) return 'Change an issue'
  return AGENT_AUTHORIZATION_CAPABILITY_LABELS[key.capability]
}
