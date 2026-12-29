import type { AgentAuthorizationMode } from './agent-authorization'

/**
 * The capabilities an authorization request can ask for.
 *
 * Deliberately closed. A new capability has to be added here and declared at its call site, which
 * is what stops a request from arriving with an unrecognised capability and being matched against a
 * grant the user never meant to give.
 */
export const AGENT_AUTHORIZATION_CAPABILITIES = [
  'actions.execute',
  'actions.stop',
  'browser.preview',
  'mcp.tool-call',
  'mcp.sampling',
  'sessions.export-write',
  'sessions.attachment-read',
  'sessions.resource-read',
] as const

export type AgentAuthorizationCapability = (typeof AGENT_AUTHORIZATION_CAPABILITIES)[number]

/** Whether a stored capability is one this build knows; a newer build's is not. */
export function isAgentAuthorizationCapability(
  value: string,
): value is AgentAuthorizationCapability {
  return AGENT_AUTHORIZATION_CAPABILITIES.some((capability) => capability === value)
}

/**
 * What a grant is bound to.
 *
 * Follows Codex's `McpToolApprovalKey { server, connector_id, tool_name }`: the requester, a stable id
 * for it, and the exact resource, never the arguments. Keying on arguments would split one intent
 * across every argument combination and let attacker-controlled values decide whether a grant applies.
 *
 * `requesterId` is the identity; `requester` is the display name and is deliberately NOT part of
 * matching. The first version keyed on the name alone, which had one harmless failure and one unsafe
 * one: renaming a server dropped its grants, which merely re-prompts, but giving a different server
 * config a name a previous one used silently handed it every grant the old one held. A grant must not
 * move because a label was reused.
 *
 * `resource` is absent for capabilities that have no sub-resource worth naming, such as sampling,
 * where the requester and the capability are the whole identity.
 */
export interface AgentAuthorizationScopeKey {
  readonly requester: string
  readonly requesterId: string
  readonly capability: AgentAuthorizationCapability
  readonly resource?: string
}

/**
 * The requester every pull request write asks under. Its rules live in
 * `pull-request-authorization.ts`, which the Host loads with the pull request tools, so the Host
 * tells a pull request key apart by this id alone.
 */
export const PULL_REQUEST_REQUESTER_ID = 'openwaggle:pull-requests'

/**
 * The requester every issue write asks under. Like pull request writes, its standing approvals are
 * kept on this machine only (ADR 0101), never in the project's shared settings file.
 */
export const ISSUE_REQUESTER_ID = 'openwaggle:issues'

/** Requesters whose standing approvals are kept on this machine only (ADR 0101). */
export function isMachineOnlyAuthorizationRequester(requesterId: string) {
  return requesterId === PULL_REQUEST_REQUESTER_ID || requesterId === ISSUE_REQUESTER_ID
}

/** A persisted grant, with the moment it was given so Settings can show it. */
export interface ScopedAuthorizationGrant extends AgentAuthorizationScopeKey {
  readonly grantedAt: number
}

/**
 * A kept grant as Settings lists it: from the project's settings file, or kept on this machine only
 * (the pull request tools' "Always allow"). Revoke takes the key alone; the Host finds the place.
 */
export interface ListedAuthorizationGrant extends ScopedAuthorizationGrant {
  readonly place: 'project' | 'machine'
}

/**
 * The Settings list: the project's grants, then this machine's. `machineUnreadable` is set when the
 * Host could not read this machine's approvals (a hand-edited file, a module that did not load):
 * the project's are listed all the same, and none of this machine's applies until they can be read.
 */
export interface AuthorizationGrantList {
  readonly grants: readonly ListedAuthorizationGrant[]
  readonly machineUnreadable?: true
}

/**
 * How far an approval reaches.
 *
 * `once` leaves nothing behind. `session` lives only in memory for the current session. `project`
 * is "Always allow": written to the project config and kept until revoked, except for the pull
 * request tools, whose standing approvals the Host keeps on this machine only
 * (`pull-request-authorization.ts`).
 */
export const AGENT_AUTHORIZATION_DECISION_SCOPES = ['once', 'session', 'project'] as const

/**
 * Stable string form of a key, for map lookups and for comparing two keys.
 *
 * Built from `requesterId`, never the display name, so a rename neither drops a grant nor lets a
 * reused name inherit one.
 */
export function authorizationScopeKeyId(key: AgentAuthorizationScopeKey) {
  return `${key.capability}\u0000${key.requesterId}\u0000${key.resource ?? ''}`
}

/**
 * Whether two keys are the same grant.
 *
 * An absent `resource` matches only another absent `resource`. It is never a wildcard, so a grant
 * for one tool cannot be stretched to cover a server's whole tool list, including tools the server
 * adds in a later version.
 */
export function authorizationScopeKeysMatch(
  left: AgentAuthorizationScopeKey,
  right: AgentAuthorizationScopeKey,
) {
  return authorizationScopeKeyId(left) === authorizationScopeKeyId(right)
}

/** Finds the grant covering a key, or `undefined` when the user has granted nothing for it. */
export function findMatchingGrant(
  grants: readonly ScopedAuthorizationGrant[],
  key: AgentAuthorizationScopeKey,
) {
  return grants.find((grant) => authorizationScopeKeysMatch(grant, key))
}

/**
 * Human-readable label for a capability. Prompts and Settings name a grant with
 * `authorizationCapabilityLabel`, which also reads the requester.
 */
export const AGENT_AUTHORIZATION_CAPABILITY_LABELS = {
  'actions.execute': 'Run project actions',
  'actions.stop': 'Stop project actions',
  'browser.preview': 'Control browser preview',
  'mcp.tool-call': 'Run a tool',
  'mcp.sampling': 'Use your model',
  'sessions.export-write': 'Write Session exports',
  'sessions.attachment-read': 'Read Session attachments',
  'sessions.resource-read': 'Read Session export resources',
} satisfies Record<AgentAuthorizationCapability, string>

/** Modes in which a matching grant is consulted at all. */
export function modeConsultsGrants(mode: AgentAuthorizationMode) {
  return mode === 'ask-for-approval'
}
