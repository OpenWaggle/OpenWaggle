import { SessionId, SupportedModelId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import {
  type CreatePiRunSessionRuntimeInput,
  runtimeIsolationOptions,
} from '../run-session-runtime-input'

const CHAT_FOLDER = '/home/.openwaggle/chats/2026-12-04-split-the-rent-chat0001'

function runInput(
  session: { readonly projectPath: string | null; readonly chatFolderPath?: string },
  chatInstructions?: string,
) {
  return fromPartial<CreatePiRunSessionRuntimeInput>({
    session: fromPartial({ id: SessionId('session'), messages: [], ...session }),
    projectPath: session.chatFolderPath ?? session.projectPath ?? '',
    runId: 'run',
    payload: fromPartial({ text: 'Go.', attachments: [] }),
    modelReference: SupportedModelId('provider/model'),
    signal: new AbortController().signal,
    onEvent: vi.fn(),
    ...(chatInstructions === undefined ? {} : { chatInstructions }),
  })
}

describe('the runtime of a Run', () => {
  it('gives a Chat its folder and the Chat instructions for its opening', () => {
    const options = runtimeIsolationOptions(
      runInput({ projectPath: null, chatFolderPath: CHAT_FOLDER }, 'Answer in Portuguese.'),
    )

    expect(options.chat).toEqual({
      folderPath: CHAT_FOLDER,
      instructions: 'Answer in Portuguese.',
    })
  })

  it('keeps Pi’s opening for a project Session, and for a Chat moved to a project', () => {
    const project = runtimeIsolationOptions(
      runInput({ projectPath: '/repo' }, 'Answer in Portuguese.'),
    )
    const moved = runtimeIsolationOptions(
      runInput({ projectPath: '/repo', chatFolderPath: CHAT_FOLDER }, 'Answer in Portuguese.'),
    )

    expect(project).not.toHaveProperty('chat')
    expect(moved).not.toHaveProperty('chat')
  })
})
