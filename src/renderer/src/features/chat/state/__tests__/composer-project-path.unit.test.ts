import { SessionId } from '@shared/types/brand'
import type { SessionDetail, SessionSummary } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import type { ChatState } from '../chat-store-types'
import { composerProjectPath } from '../composer-project-path'

/** The saved open project, which still names the project the person left. */
const SAVED = '/projects/left-behind'
const PROJECT_B = '/projects/b'
const CHAT_FOLDER = '/home/.openwaggle/chats/2026-12-01-rent-chat0001'
const SESSION = SessionId('session-1')

type ComposerState = Pick<ChatState, 'activeSessionId' | 'activeSession' | 'draftSession'>
/** Name, what is open, the saved open project, the selected Session's summary, the answer. */
type Row = readonly [string, ComposerState, string | null, SessionSummary | null, string | null]

const nothingOpen: ComposerState = {
  activeSessionId: null,
  activeSession: null,
  draftSession: null,
}
/** Selected, with its detail still loading. */
const selectedNotLoaded: ComposerState = { ...nothingOpen, activeSessionId: SESSION }

function opened(session: Pick<SessionDetail, 'projectPath' | 'chatFolderPath'>) {
  return {
    ...nothingOpen,
    activeSessionId: SESSION,
    activeSession: fromPartial<SessionDetail>({ id: SESSION, ...session }),
  } satisfies ComposerState
}

function draft(projectPath: string | null) {
  return { ...nothingOpen, draftSession: { projectPath } } satisfies ComposerState
}

const chatSummary = fromPartial<SessionSummary>({
  id: SESSION,
  projectPath: null,
  chatFolderPath: CHAT_FOLDER,
})
const projectSummary = fromPartial<SessionSummary>({ id: SESSION, projectPath: PROJECT_B })

describe('composerProjectPath', () => {
  it.each([
    ['an open Chat', opened({ projectPath: null, chatFolderPath: CHAT_FOLDER }), SAVED, null, null],
    [
      'an open project Session whose project differs from the saved one',
      opened({ projectPath: PROJECT_B }),
      SAVED,
      projectSummary,
      PROJECT_B,
    ],
    // A Chat just moved to a project: its detail is current before the catalog is.
    [
      'an open Session whose catalog summary lags its detail',
      opened({ projectPath: PROJECT_B }),
      SAVED,
      chatSummary,
      PROJECT_B,
    ],
    // A Cutover or Pi CLI Session has no project and is not a Chat.
    ['an open Session with no project', opened({ projectPath: null }), SAVED, null, SAVED],
    // The saved project still names the project the person left while a Chat's detail loads: the
    // terminal, the Right panel and the send gate named it, and a terminal started in its checkout.
    ['a Chat selected but not loaded', selectedNotLoaded, SAVED, chatSummary, null],
    [
      'a project Session selected but not loaded',
      selectedNotLoaded,
      SAVED,
      projectSummary,
      PROJECT_B,
    ],
    // On a cold start the route can select a Session before the catalog loads. Nothing says it is a
    // Chat, so it keeps the saved project: every project Session would otherwise lose its project
    // for a moment, and New session pressed then would start a Chat.
    ['a Session selected with no summary yet', selectedNotLoaded, SAVED, null, SAVED],
    // The chat route clears the saved project for a Chat in the background, and a New chat draft
    // that read it sent its first message and files to the project the person left.
    ['a New chat draft with a stale saved project', draft(null), SAVED, null, null],
    // The saved project keys the draft composer's worktree plan and branch row (project-actions).
    ['a project draft with a saved project', draft(PROJECT_B), SAVED, null, SAVED],
    ['a project draft with no saved project', draft(PROJECT_B), null, null, PROJECT_B],
    ['nothing open', nothingOpen, SAVED, null, SAVED],
  ] satisfies readonly Row[])('%s', (_name, state, saved, selectedSummary, expected) => {
    expect(composerProjectPath(state, saved, selectedSummary)).toBe(expected)
  })
})
