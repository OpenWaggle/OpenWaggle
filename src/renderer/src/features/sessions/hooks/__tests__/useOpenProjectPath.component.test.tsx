import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { renderHook } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state/session-store'
import { usePreferencesStore } from '@/features/settings/state'
import { useOpenProjectPath } from '../useOpenProjectPath'

const LEFT_PROJECT = '/projects/left-behind'
const PROJECT_B = '/projects/b'
const SESSION = SessionId('session-1')
const initialChat = useChatStore.getState()
const initialSessions = useSessionStore.getState()
const initialPreferences = usePreferencesStore.getState()

beforeEach(() => {
  // The chat route has not cleared the saved project yet: it still names the one the person left.
  usePreferencesStore.setState({
    settings: { ...usePreferencesStore.getState().settings, projectPath: LEFT_PROJECT },
  })
})

afterEach(() => {
  useChatStore.setState(initialChat, true)
  useSessionStore.setState(initialSessions, true)
  usePreferencesStore.setState(initialPreferences, true)
})

describe('useOpenProjectPath while the selected Session detail loads', () => {
  // The terminal, the Right panel and the send gate named the project the person left, and a
  // terminal toggled then started in its checkout.
  it.each([
    ['a Chat', { projectPath: null, chatFolderPath: '/chats/rent' }, null],
    ['a project Session', { projectPath: PROJECT_B }, PROJECT_B],
  ] satisfies readonly (readonly [
    string,
    Pick<SessionSummary, 'projectPath' | 'chatFolderPath'>,
    string | null,
  ])[])('names what the catalog says of %s, not the saved project', (_kind, summary, expected) => {
    useChatStore.setState({ activeSessionId: SESSION, activeSession: null, draftSession: null })
    useSessionStore.setState({
      sessions: [fromPartial<SessionSummary>({ id: SESSION, ...summary })],
    })

    expect(renderHook(() => useOpenProjectPath()).result.current).toBe(expected)
  })
})
