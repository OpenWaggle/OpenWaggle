import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useBranchSummaryStore, useChatStore } from '@/features/chat/state'
import { buildComposerDraftContextKey } from '@/features/composer/lib/composer-draft-context'
import { useComposerStore } from '@/features/composer/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useScopedComposerDrafts } from '../useScopedComposerDrafts'

/*
 * Where a draft's unsent text is kept while the saved open project still names the project the
 * person left: the chat route clears it for a Chat in the background (ADR 0075). A New chat
 * draft keeps its text with the other new Chats; a project draft keeps it with the saved project.
 */
const PREVIOUS = '/repo/previous'
const PREVIOUS_PROJECT_TEXT = 'Fix the flaky provider test'

const previousProjectDraftKey = buildComposerDraftContextKey({
  projectPath: PREVIOUS,
  sessionId: null,
})
const newChatDraftKey = buildComposerDraftContextKey({ projectPath: null, sessionId: null })

function openDraft(projectPath: string | null) {
  useChatStore.setState({
    activeSessionId: null,
    activeSession: null,
    draftSession: { projectPath },
  })
  renderHook(() => useScopedComposerDrafts(null))
}

describe('useScopedComposerDrafts for a draft while the saved project is the previous one', () => {
  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
    useSessionStore.setState(useSessionStore.getInitialState())
    useBranchSummaryStore.setState(useBranchSummaryStore.getInitialState())
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: PREVIOUS } })
    useComposerStore
      .getState()
      .saveScopedDraft(previousProjectDraftKey, { input: PREVIOUS_PROJECT_TEXT, attachments: [] })
  })

  afterEach(() => {
    useChatStore.setState(useChatStore.getInitialState(), true)
  })

  it("keeps a New chat draft's text with the new Chats, not the previous project's", () => {
    openDraft(null)

    expect(useComposerStore.getState().activeDraftContextKey).toBe(newChatDraftKey)
    expect(useComposerStore.getState().input).toBe('')
  })

  it("keeps a project draft's text with the saved project", () => {
    openDraft(PREVIOUS)

    expect(useComposerStore.getState().activeDraftContextKey).toBe(previousProjectDraftKey)
    expect(useComposerStore.getState().input).toBe(PREVIOUS_PROJECT_TEXT)
  })
})
