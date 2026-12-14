import { describe, expect, it } from 'vitest'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_UI_REVISION_33_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-protocol'
import {
  LOCAL_SESSION_REVISION_32_CAPABILITIES,
  LOCAL_SESSION_REVISION_33_CAPABILITIES,
} from '../../../shared/types/local-session-protocol-revisions'
import { supportedRevisionsForCommand } from '../local-session-client'

const CREATE_CHAT = decodeLocalSessionCommandPayload({
  contract: 'host-ui-v1',
  request: {
    contractVersion: 1,
    requestId: 'request-chat',
    channel: 'sessions:create-chat',
    args: [{ kind: 'value', value: 'Split the rent' }],
  },
})

const MOVE_CHAT = decodeLocalSessionCommandPayload({
  contract: 'local-ui-v1',
  request: {
    requestId: 'request-move',
    command: { operation: 'move-to-project', sessionId: 'chat-1', projectPath: '/projects/gosafe' },
  },
})

describe('Local Session Chats protocol revision', () => {
  it('ships creating a Chat, reading its folder, listing its files and moving it (ADR 0076)', () => {
    expect(HOST_UI_REVISION_33_REQUIRED_CHANNELS).toEqual([
      'sessions:create-chat',
      'sessions:chat-folder-contents',
      'sessions:chat-folder-files',
      'sessions:owned-chat-folder-count',
      'sessions:move-to-project',
    ])
  })

  it('sends sessions:create-chat only to a revision-33 Host', () => {
    expect(supportedRevisionsForCommand(CREATE_CHAT)).toEqual([36])
    expect(() => decodeLocalSessionCommandPayloadForRevision(CREATE_CHAT, 32)).toThrow(
      /revision 33/,
    )
    expect(decodeLocalSessionCommandPayloadForRevision(CREATE_CHAT, 33)).toEqual(CREATE_CHAT)
  })

  it('sends a move of a Chat to a project only to a revision-33 Host', () => {
    expect(supportedRevisionsForCommand(MOVE_CHAT)).toEqual([36])
    expect(() => decodeLocalSessionCommandPayloadForRevision(MOVE_CHAT, 32)).toThrow(/revision 33/)
  })

  it('advertises the Chats capability from revision 33', () => {
    expect(LOCAL_SESSION_REVISION_32_CAPABILITIES).not.toContain('host-ui:chats-v1')
    expect(LOCAL_SESSION_REVISION_33_CAPABILITIES).toContain('host-ui:chats-v1')
  })
})
