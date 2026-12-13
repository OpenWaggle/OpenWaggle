import type { MessagePart } from '@shared/types/agent'
import { MessageId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionNode } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import { sessionTreeNodeView } from '../session-data-view'

function filePart(name: string) {
  const part: MessagePart = {
    type: 'attachment',
    attachment: {
      id: `attachment-${name}`,
      kind: 'text',
      name,
      path: `/private/attachments/${name}`,
      mimeType: 'text/plain',
      sizeBytes: 12,
      extractedText: 'the text of the file',
    },
  }
  return part
}

/** A prompt as the Host stores it: its text, when it has any, then its files. */
function promptNode(text: string, files: readonly string[]) {
  const parts: MessagePart[] = [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...files.map(filePart),
  ]
  const node: SessionNode = {
    id: SessionNodeId('prompt'),
    sessionId: SessionId('session-1'),
    parentId: null,
    piEntryType: 'message',
    kind: 'user_message',
    role: 'user',
    timestampMs: 0,
    createdOrder: 0,
    pathDepth: 0,
    message: { id: MessageId('prompt'), role: 'user', parts, createdAt: 0 },
    contentJson: JSON.stringify({ parts }),
    metadataJson: '{}',
  }
  return node
}

/** What the Session tree carries of a message for its label, its filter and the prompt rail. */
describe('the preview of a message in the Session tree', () => {
  it('names the files of a message sent as files alone, never their paths or text (#590)', () => {
    const view = sessionTreeNodeView(promptNode('', ['notes.txt', 'plan.md']))

    expect(view).toMatchObject({ preview: 'notes.txt, plan.md', hasMessage: true })
    expect(view).not.toHaveProperty('contentJson')
  })

  it('is the message’s own text when it has files too', () => {
    expect(sessionTreeNodeView(promptNode('read this', ['notes.txt'])).preview).toBe('read this')
  })

  it('is absent for a message with neither text nor files', () => {
    expect(sessionTreeNodeView(promptNode('', []))).not.toHaveProperty('preview')
  })
})
