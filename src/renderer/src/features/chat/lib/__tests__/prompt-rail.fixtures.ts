import type { MessagePart } from '@shared/types/agent'
import { MessageId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type {
  SessionNode,
  SessionNodeKind,
  SessionTreeNode,
  SessionWorkspace,
} from '@shared/types/session'
import { sessionTreeNodeView } from '@shared/utils/session-data-view'
import { messagePartToUIParts } from '../chat-message-conversion'
import type { ChatRow } from '../types-chat-row'

export const RAIL_SESSION_ID = SessionId('session-rail')

/** One node of a straight path: `[id, kind, preview]`, each the child of the one before. */
export type PathNode = readonly [id: string, kind: SessionNodeKind, preview?: string]

function treeNode(node: PathNode, index: number, path: readonly PathNode[], hiveWake: boolean) {
  const [id, kind, preview] = node
  const parent = path[index - 1]
  const result: SessionTreeNode = {
    id: SessionNodeId(id),
    sessionId: RAIL_SESSION_ID,
    parentId: parent ? SessionNodeId(parent[0]) : null,
    piEntryType: 'message',
    kind,
    timestampMs: index,
    createdOrder: index,
    pathDepth: index,
    ...(preview === undefined ? {} : { preview }),
    ...(hiveWake ? { hiveWake: true as const } : {}),
  }
  return result
}

/**
 * A workspace whose window starts `startIndex` entries into a straight path, as the Host returns
 * for a long Session: the tree names every node, the transcript path only the loaded ones.
 */
export function windowedWorkspace(
  path: readonly PathNode[],
  startIndex: number,
  hiveWakeIds: readonly string[] = [],
) {
  const nodes = path.map((node, index) =>
    treeNode(node, index, path, hiveWakeIds.includes(node[0])),
  )
  const workspace: SessionWorkspace = {
    tree: {
      session: {
        id: RAIL_SESSION_ID,
        title: 'Prompt rail',
        projectPath: '/repo',
        createdAt: 1,
        updatedAt: 2,
      },
      nodes,
      branches: [],
      branchStates: [],
      uiState: null,
    },
    activeBranchId: null,
    activeNodeId: nodes.at(-1)?.id ?? null,
    transcriptPath: nodes.slice(startIndex).map((node) => ({ node, isActive: true })),
    transcriptWindow: { startIndex, pathLength: nodes.length },
  }
  return workspace
}

function messageRow(message: UIMessage) {
  const row: ChatRow = {
    type: 'message',
    message,
    isStreaming: false,
    isRunActive: false,
    showTurnDivider: false,
  }
  return row
}

export function promptRow(id: string, text = id) {
  return messageRow({ id, role: 'user', parts: [{ type: 'text', content: text }] })
}

export function replyRow(id: string, text = id) {
  return messageRow({ id, role: 'assistant', parts: [{ type: 'text', content: text }] })
}

/** A prompt sent as one file and no text, as the Host stores it. */
function fileOnlyParts(name: string) {
  const parts: MessagePart[] = [
    {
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
    },
  ]
  return parts
}

/** What the Session tree carries as the preview of a prompt sent as one file and no text. */
export function fileOnlyTreePreview(id: string, name: string) {
  const node: SessionNode = {
    id: SessionNodeId(id),
    sessionId: RAIL_SESSION_ID,
    parentId: null,
    piEntryType: 'message',
    kind: 'user_message',
    role: 'user',
    timestampMs: 0,
    createdOrder: 0,
    pathDepth: 0,
    message: { id: MessageId(id), role: 'user', parts: fileOnlyParts(name), createdAt: 0 },
    contentJson: '{}',
    metadataJson: '{}',
  }
  return sessionTreeNodeView(node).preview ?? ''
}

/** The loaded row of the same prompt. */
export function fileOnlyPromptRow(id: string, name: string) {
  return messageRow({ id, role: 'user', parts: fileOnlyParts(name).flatMap(messagePartToUIParts) })
}

/** The Host's Hive wake notice: a user row the user did not write. */
export function hiveWakeRow(id: string) {
  return messageRow({
    id,
    role: 'user',
    parts: [{ type: 'text', content: 'Worker updates arrived' }],
    metadata: { hiveWake: true },
  })
}
