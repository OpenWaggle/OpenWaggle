import type { SessionCapability } from '@shared/types/session-capability'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'

const EVENT_CAPABILITY = {
  'session-transport': 'sessions:read',
  'session-worktree-launch': 'sessions:read',
  'session-waggle-transport': 'sessions:read',
  'session-waggle-turn': 'sessions:read',
  'session-export-changed': 'sessions:export',
  'session-state-changed': 'sessions:discover',
  'session-list-changed': 'sessions:discover',
  // Names the Session only: its links are read through a Host UI channel.
  'session-change-requests-changed': 'sessions:discover',
  'session-issues-changed': 'sessions:discover',
  'semantic-discovery-readiness-changed': 'sessions:discover',
  'default-thinking-level-changed': 'sessions:discover',
  'session-title-model-refused': 'sessions:discover',
  'session-deletion-kept-worktree': 'sessions:discover',
  // A preview can quote a request, a reply or an error.
  'desktop-notification-shown': 'sessions:read',
  'desktop-notification-withdrawn': 'sessions:discover',
  // Sessionless: only the unscoped desktop caller sees these. A request or a sign-in status can
  // carry a sign-in link.
  'client-request': 'sessions:read',
  'provider-sign-in-status': 'sessions:read',
  'git-operation-progress': 'sessions:discover',
  'worktree-inventory-changed': 'sessions:discover',
  // Names a provider's key, never a note.
  'memory-providers-changed': 'sessions:discover',
  // Names a request by its address; desktop-only, as its repository may be private.
  'change-requests-changed': 'sessions:discover',
  'issues-changed': 'sessions:discover',
  // Progress of a desktop repository clone; desktop-only.
  'repository-clone-progress': 'sessions:discover',
  // A group summary quotes the start of each member's reply.
  'parallel-waggle-group-changed': 'sessions:read',
} as const satisfies Record<SessionHostEventPayload['kind'], SessionCapability>

export function requiredCapabilityForSessionEvent(payload: SessionHostEventPayload) {
  return EVENT_CAPABILITY[payload.kind]
}
