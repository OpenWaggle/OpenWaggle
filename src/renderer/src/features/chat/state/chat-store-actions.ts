import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { SessionId } from '@shared/types/brand'
import type { SupportedModelId } from '@shared/types/llm'
import type { SessionDetail, SessionWorktreePlan } from '@shared/types/session'
import type { ThinkingLevel } from '@shared/types/settings'
import { carryRemovedSessionDraft, useComposerStore } from '@/features/composer/state'
import { useDiffScopeStore } from '@/features/diff-panel'
import { prepareDraftWorktreePlan } from '@/features/git/state'
import { useSessionStore } from '@/features/sessions/state'
import { api } from '@/shared/lib/ipc'
import { useBackgroundRunStore } from './background-run-store'
import { customBranchSummaryDraft } from './branch-summary-store'
import {
  clearDraftMaterializing,
  finishCreatedSession,
  handleStoreError,
  isSameSessionId,
  mergeSummary,
  refreshSessionStoreForSession,
  removeSummary,
  toSessionId,
  toSummary,
} from './chat-store-helpers'
import {
  reloadCatalogWithoutMissingSession,
  removeMissingSession,
} from './chat-store-missing-session'
import { createSessionModelActions, withPendingSessionModel } from './chat-store-session-model'
import {
  joinSessionDetailPrefetch,
  keepSessionDetail,
  prefetchSessionDetail,
} from './chat-store-session-prefetch'
import { beginSessionRead, markSessionMutation } from './chat-store-session-reads'
import { revalidateCachedSession } from './chat-store-session-revalidation'
import { applySessionTitle } from './chat-store-title-actions'
import type { createChatDraftActions } from './chat-store-chat-draft'
import type { ChatActions, ChatState } from './chat-store-types'
import {
  draftMaterializationGeneration,
  invalidateDraftMaterialization,
} from './draft-session-materialization'
import { draftSessionAllowed, sessionSelectionAllowed } from './session-selection-guard'

type ChatSet = (partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) => void
type ChatGet = () => ChatState

let latestSessionLoad = 0

const setError = (set: ChatSet) => (error: string) => set({ error })

async function loadSessions(set: ChatSet, get: ChatGet) {
  latestSessionLoad += 1
  const loadRequestId = latestSessionLoad
  try {
    const sessionStore = useSessionStore.getState()
    await sessionStore.loadSessions()
    if (loadRequestId !== latestSessionLoad) return
    const current = get()
    const sessions = useSessionStore.getState().sessions
    const activeSessionId = current.activeSessionId
    const activeSession = activeSessionId
      ? (current.sessionById.get(activeSessionId) ?? current.activeSession)
      : null

    set({
      sessions: [...sessions],
      draftSession: activeSessionId ? null : current.draftSession,
      activeSession,
      error: null,
    })
    if (activeSessionId && !activeSession && !current.missingSessionIds.has(activeSessionId)) {
      void get().refreshSession(activeSessionId)
    }
  } catch (err) {
    if (loadRequestId !== latestSessionLoad) return
    handleStoreError(err, 'load sessions', setError(set))
  }
}

/** Sends only the trailing arguments that are set: the Host refuses an extra `undefined`. */
function requestSession(
  projectPath: string,
  worktreePlan: SessionWorktreePlan | undefined,
  model: SupportedModelId | undefined,
  thinkingLevel: ThinkingLevel | undefined,
) {
  if (thinkingLevel) return api.createSession(projectPath, worktreePlan, model, thinkingLevel)
  if (model) return api.createSession(projectPath, worktreePlan, model)
  if (worktreePlan) return api.createSession(projectPath, worktreePlan)
  return api.createSession(projectPath)
}

function resolveCreatedSessionFlags(
  initial: ChatState,
  current: ChatState,
  projectPath: string,
  generation: number,
  options?: { readonly activate?: boolean },
) {
  const createsCurrentDraft =
    initial.activeSessionId === null &&
    (initial.draftSession === null || initial.draftSession.projectPath === projectPath)
  const stayInBackground = options?.activate === false
  const shouldActivate =
    !stayInBackground &&
    generation === draftMaterializationGeneration() &&
    current.activeSessionId === initial.activeSessionId
  return { createsCurrentDraft, stayInBackground, shouldActivate }
}

async function createSession(
  projectPath: string,
  set: ChatSet,
  get: ChatGet,
  worktreePlan?: SessionWorktreePlan,
  thinkingLevel?: ThinkingLevel,
  options?: { readonly activate?: boolean },
) {
  const initial = get()
  const generation = draftMaterializationGeneration()
  const createsCurrentDraft =
    initial.activeSessionId === null &&
    (initial.draftSession === null || initial.draftSession.projectPath === projectPath)
  const selectedModel = createsCurrentDraft ? initial.draftSession?.selectedModel : undefined
  const setMaterializingHere =
    createsCurrentDraft && Boolean(initial.draftSession) && !initial.draftSession?.isMaterializing
  if (setMaterializingHere && initial.draftSession) {
    set({ draftSession: { ...initial.draftSession, isMaterializing: true } })
  }
  try {
    const session = await requestSession(projectPath, worktreePlan, selectedModel, thinkingLevel)
    const flags = resolveCreatedSessionFlags(initial, get(), projectPath, generation, options)
    finishCreatedSession(set, get, session, {
      projectPath,
      createsCurrentDraft: flags.createsCurrentDraft,
      shouldActivate: flags.shouldActivate,
      stayInBackground: flags.stayInBackground && setMaterializingHere,
      generation,
    })
    return session.id
  } catch (err) {
    if (setMaterializingHere && generation === draftMaterializationGeneration()) {
      clearDraftMaterializing(set, projectPath)
    }
    handleStoreError(err, 'create session', setError(set))
    throw err
  }
}

function setActiveSession(id: SessionId | null, set: ChatSet, get: ChatGet) {
  if (!sessionSelectionAllowed(id)) return
  if (id !== get().activeSessionId) invalidateDraftMaterialization()
  if (!id || get().missingSessionIds.has(id)) {
    set({ activeSessionId: null, activeSession: null, draftSession: null })
    return
  }

  keepSessionDetail(id)
  const cached = get().sessionById.get(id) ?? null
  set({ activeSessionId: id, activeSession: cached, draftSession: null })
  if (!cached) {
    // The view that shows the Session reads its workspace, tree included; reading the tree again
    // once this detail lands moved a long Session's tree and transcript window a second time.
    void refreshSession(id, set, get, { opening: true })
    return
  }
  void revalidateCachedSession(cached, get, beginSessionRead(id).isCurrent)
}

async function refreshSession(
  id: SessionId,
  set: ChatSet,
  get: ChatGet,
  options: { readonly opening?: boolean } = {},
) {
  // Opening shares a hovered row's read still in flight; any other refresh reads anew.
  const prefetched = options.opening ? joinSessionDetailPrefetch(id) : null
  const read = beginSessionRead(id)
  try {
    // A failed prefetch is the hover's, not the open's: the open reads again and reports its own.
    const session = await (prefetched?.catch(() => api.getSessionDetail(id)) ??
      api.getSessionDetail(id))
    if (!read.isLatest()) return
    const wasActiveSession = isSameSessionId(get().activeSessionId, id)
    if (!session) {
      // Before the view leaves it, so the text written in it goes to New session.
      if (wasActiveSession) carryRemovedSessionDraft(id, customBranchSummaryDraft(id))
      removeMissingSession(id, set)
      reloadCatalogWithoutMissingSession()
      return
    }
    get().upsertSession(session)
    // Opening reads the opened Session's catalog entry alone: the catalog page lists no Worker
    // (ADR 0051, amended 2026-12-22), and reading every page again on each open is waste.
    if (options.opening) void useSessionStore.getState().refreshCatalogSessions([id])
    else refreshSessionStoreForSession(id, get().activeSessionId)
  } catch (err) {
    if (!read.isLatest()) return
    handleStoreError(err, 'refresh session', setError(set))
  }
}

async function setSessionAuthorizationMode(
  id: SessionId,
  authorizationMode: AgentAuthorizationMode | null,
  set: ChatSet,
  get: ChatGet,
) {
  const previous = get().sessionById.get(id) ?? null
  if (previous) {
    // `null` clears the override, so the optimistic copy must drop the field rather than store a
    // mode. Keeping one here would show an override the session no longer has.
    const { authorizationMode: _cleared, ...withoutOverride } = previous
    upsertSession(
      authorizationMode === null ? withoutOverride : { ...previous, authorizationMode },
      set,
    )
  }

  try {
    await api.setSessionAuthorizationMode(id, authorizationMode)
    refreshSessionStoreForSession(id, get().activeSessionId)
  } catch (err) {
    if (previous) {
      upsertSession(previous, set)
    }
    handleStoreError(err, 'set session authorization mode', setError(set))
    throw err
  }
}

function upsertSession(session: SessionDetail, set: ChatSet) {
  markSessionMutation(session.id)
  set((state) => {
    const sessionById = new Map(state.sessionById)
    const missingSessionIds = new Set(state.missingSessionIds)
    sessionById.set(session.id, session)
    missingSessionIds.delete(session.id)
    return {
      sessionById,
      missingSessionIds,
      sessions: session.archived
        ? removeSummary(state.sessions, session.id)
        : mergeSummary(state.sessions, toSummary(session)),
      draftSession: state.activeSessionId === session.id ? null : state.draftSession,
      activeSession: state.activeSessionId === session.id ? session : state.activeSession,
      error: null,
    }
  })
}

async function deleteSession(
  id: SessionId,
  options: Parameters<ChatActions['deleteSession']>[1],
  set: ChatSet,
  get: ChatGet,
) {
  try {
    // Forgotten only once the Host deleted it, so a refusal leaves nothing to put back. The lists
    // hide a Session while it is being deleted (`useSessionRemovalStore`).
    const result = await (options ? api.deleteSession(id, options) : api.deleteSession(id))
    removeMissingSession(id, set)
    useBackgroundRunStore.getState().clearRunRenderSnapshot(id)
    useComposerStore.getState().clearScopedDraftsForSession(String(id))
    useDiffScopeStore.getState().removeThread(String(id))
    const activeSessionId = get().activeSessionId
    const sessions = useSessionStore.getState()
    // The open Session reloads with the catalog; with none open there is no tree to read.
    if (activeSessionId) void sessions.refreshSessionsAndTree(toSessionId(activeSessionId))
    else void sessions.loadSessions()
    return result
  } catch (err) {
    handleStoreError(err, 'delete session', setError(set))
    throw err
  }
}

function updateSessionTitle(id: SessionId, title: string, set: ChatSet, get: ChatGet) {
  applySessionTitle(id, title, set)
  refreshSessionStoreForSession(id, get().activeSessionId)
}

export function createChatActions(set: ChatSet, get: ChatGet) {
  return {
    loadSessions: () => loadSessions(set, get),
    createSession: (projectPath, worktreePlan, thinkingLevel, options) =>
      createSession(projectPath, set, get, worktreePlan, thinkingLevel, options),
    startDraftSession: (projectPath = null) => {
      if (!draftSessionAllowed()) return
      invalidateDraftMaterialization()
      const state = get()
      const previousProjectPath =
        state.draftSession?.projectPath ?? state.activeSession?.projectPath ?? null
      prepareDraftWorktreePlan(previousProjectPath, projectPath)
      set({ activeSessionId: null, activeSession: null, draftSession: { projectPath } })
    },
    setActiveSessionId: (id) => get().setActiveSession(id),
    setActiveSession: (id) => setActiveSession(id, set, get),
    refreshSession: (id) => refreshSession(id, set, get),
    prefetchSessionDetail: (id) => prefetchSessionDetail(id, set, get),
    setSessionAuthorizationMode: (id, authorizationMode) =>
      setSessionAuthorizationMode(id, authorizationMode, set, get),
    ...createSessionModelActions(set, get),
    upsertSession: (session) => upsertSession(withPendingSessionModel(session), set),
    deleteSession: (id, options) => deleteSession(id, options, set, get),
    applySessionTitle: (id, title) => applySessionTitle(id, title, set),
    updateSessionTitle: (id, title) => updateSessionTitle(id, title, set, get),
    clearError: () => set({ error: null }),
  } satisfies Omit<ChatActions, keyof ReturnType<typeof createChatDraftActions>>
}
