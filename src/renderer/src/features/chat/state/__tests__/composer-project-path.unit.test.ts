import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import type { ChatState } from '../chat-store-types'
import { composerProjectPath } from '../composer-project-path'

const SAVED = '/projects/left-behind'
const PROJECT_B = '/projects/b'
const CHAT_FOLDER = '/home/.openwaggle/chats/2026-12-01-rent-chat0001'
const SESSION = SessionId('session-1')

type ComposerState = Pick<ChatState, 'activeSessionId' | 'activeSession' | 'draftSession'>

const nothingOpen: ComposerState = {
  activeSessionId: null,
  activeSession: null,
  draftSession: null,
}
/** Selected, with its detail still loading. */
const selectedNotLoaded: ComposerState = { ...nothingOpen, activeSessionId: SESSION }

const chatSummary = fromPartial<SessionSummary>({
  id: SESSION,
  projectPath: null,
  chatFolderPath: CHAT_FOLDER,
})
const projectSummary = fromPartial<SessionSummary>({ id: SESSION, projectPath: PROJECT_B })

describe('composerProjectPath', () => {
  it.each([
    // The saved project still names the project the person left while a Chat's detail loads: the
    // terminal, the Right panel and the send gate named it, and a terminal started in its checkout.
    ['a Chat selected but not loaded', selectedNotLoaded, chatSummary, null],
    ['a project Session selected but not loaded', selectedNotLoaded, projectSummary, PROJECT_B],
    ['a Session selected with no summary yet', selectedNotLoaded, null, null],
  ] satisfies readonly (readonly [string, ComposerState, SessionSummary | null, string | null])[])(
    '%s',
    (_name, state, selectedSummary, expected) => {
      expect(composerProjectPath(state, SAVED, selectedSummary)).toBe(expected)
    },
  )
})
