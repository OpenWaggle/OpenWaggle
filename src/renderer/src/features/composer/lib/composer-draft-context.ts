import type { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'

export interface ComposerDraftContextInput {
  readonly projectPath: string | null
  readonly sessionId: SessionId | null
  readonly activeBranchId?: SessionBranchId | null
  readonly activeNodeId?: SessionNodeId | null
  readonly draftSourceNodeId?: SessionNodeId | null
}

function normalizeProjectPath(projectPath: string | null) {
  const trimmed = projectPath?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : 'no-project'
}

export function buildComposerDraftContextKey(input: ComposerDraftContextInput) {
  const projectKey = `project:${normalizeProjectPath(input.projectPath)}`
  if (!input.sessionId) {
    return `${projectKey}:new-session`
  }

  const sessionKey = `${projectKey}:session:${String(input.sessionId)}`
  if (input.draftSourceNodeId) {
    return `${sessionKey}:draft:${String(input.draftSourceNodeId)}`
  }
  if (input.activeBranchId) {
    return `${sessionKey}:branch:${String(input.activeBranchId)}`
  }
  if (input.activeNodeId) {
    return `${sessionKey}:node:${String(input.activeNodeId)}`
  }
  return `${sessionKey}:main`
}

/**
 * The draft a Session owns before its workspace hydrates. Hydration moves it to the branch the
 * workspace selects, so text written here survives a newly opened Session's first render.
 */
export function buildPendingSessionDraftContextKey(sessionId: SessionId) {
  return `session:${String(sessionId)}:pending`
}

/** Where a draft sits in its Session, so another window can file it under its own key. */
export interface SessionDraftPlace {
  /** `pending`, `stash`, or the key's tail: `main`, `branch:<id>`, `node:<id>`, `draft:<id>`. */
  readonly position: string
  /** The project the key names; `null` for none (a Chat). */
  readonly projectPath: string | null
}

const NO_PROJECT = 'no-project'
const PROJECT_PREFIX = 'project:'

/**
 * The place of `contextKey` in `sessionId`, or `null` for a key of anything else. `stashKey` is the
 * Session's Follow-up edit stash (`queuedMessageEditStashKey`).
 */
export function sessionDraftPlace(contextKey: string, sessionId: SessionId, stashKey: string) {
  if (contextKey === buildPendingSessionDraftContextKey(sessionId)) {
    const place: SessionDraftPlace = { position: 'pending', projectPath: null }
    return place
  }
  if (contextKey === stashKey) {
    const place: SessionDraftPlace = { position: 'stash', projectPath: null }
    return place
  }
  const marker = `:session:${String(sessionId)}:`
  const index = contextKey.indexOf(marker)
  if (!contextKey.startsWith(PROJECT_PREFIX) || index < 0) return null
  const project = contextKey.slice(PROJECT_PREFIX.length, index)
  const place: SessionDraftPlace = {
    position: contextKey.slice(index + marker.length),
    projectPath: project === NO_PROJECT ? null : project,
  }
  return place
}

/** The key a draft at `place` has in this window, in the project this window knows. */
export function sessionDraftContextKey(
  sessionId: SessionId,
  place: SessionDraftPlace,
  stashKey: string,
) {
  if (place.position === 'pending') return buildPendingSessionDraftContextKey(sessionId)
  if (place.position === 'stash') return stashKey
  const projectKey = `${PROJECT_PREFIX}${normalizeProjectPath(place.projectPath)}`
  return `${projectKey}:session:${String(sessionId)}:${place.position}`
}
