import { getMessageText as getAgentMessageText } from '@shared/types/agent'
import type { SessionNodeId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionTranscriptNode, SessionWorkspace } from '@shared/types/session'

interface CreateBranchDraftSelectionInput {
  readonly messages: readonly UIMessage[]
  readonly workspace: SessionWorkspace | null
  readonly messageId: string
}

export interface BranchDraftSelection {
  readonly sourceNodeId: SessionNodeId
  readonly routeNodeId: SessionNodeId
  readonly prefillText?: string
}

function getUiMessageText(message: UIMessage) {
  return message.parts.flatMap((part) => (part.type === 'text' ? [part.content] : [])).join('\n')
}

function isSummarizableAbandonedNode(node: SessionTranscriptNode) {
  return (
    node.kind === 'user_message' ||
    node.kind === 'assistant_message' ||
    node.kind === 'branch_summary' ||
    node.kind === 'compaction_summary' ||
    node.kind === 'custom'
  )
}

function pathToRootIds(
  nodesById: ReadonlyMap<string, SessionTranscriptNode>,
  nodeId: SessionNodeId,
) {
  const pathIds = new Set<string>()
  let currentId: SessionNodeId | null = nodeId

  while (currentId) {
    const currentKey: string = currentId
    if (pathIds.has(currentKey)) {
      break
    }
    pathIds.add(currentKey)
    currentId = nodesById.get(currentKey)?.parentId ?? null
  }

  return pathIds
}

function findTranscriptNode(
  workspace: SessionWorkspace | null,
  messageId: string,
  message: UIMessage | undefined,
) {
  const createdOrder = message?.metadata?.sessionNodeCreatedOrder
  // A reconciled user row keeps its optimistic id, so its node is the one its metadata names.
  const recordedNodeId = message?.metadata?.sessionNodeId
  return (
    (recordedNodeId === undefined
      ? undefined
      : workspace?.tree.nodes.find(
          (node) =>
            node.sessionId === workspace.tree.session.id && String(node.id) === recordedNodeId,
        )) ??
    workspace?.transcriptPath.find(
      (entry) =>
        entry.node.sessionId === workspace.tree.session.id && String(entry.node.id) === messageId,
    )?.node ??
    workspace?.tree.nodes.find(
      (node) => node.sessionId === workspace.tree.session.id && String(node.id) === messageId,
    ) ??
    (createdOrder === undefined
      ? undefined
      : workspace?.tree.nodes.find(
          (node) =>
            node.sessionId === workspace.tree.session.id &&
            node.createdOrder === createdOrder &&
            ((message?.role === 'user' && node.kind === 'user_message') ||
              (message?.role === 'assistant' && node.kind === 'assistant_message')),
        ))
  )
}

/**
 * The persisted user-message node a transcript message was saved as, or null while its projection
 * has not arrived. A message id is not a node id: a row sent in this window keeps its optimistic id
 * after the snapshot reconciles it, and Pi rejects that id as a fork target.
 */
export function findUserMessageNode(input: CreateBranchDraftSelectionInput) {
  const message = input.messages.find((candidate) => candidate.id === input.messageId)
  const node = findTranscriptNode(input.workspace, input.messageId, message)
  return node?.kind === 'user_message' ? node : null
}

/** The persisted assistant-message node of a turn's reply, or null before it is projected. */
export function findAssistantMessageNode(input: CreateBranchDraftSelectionInput) {
  const message = input.messages.find((candidate) => candidate.id === input.messageId)
  const node = findTranscriptNode(input.workspace, input.messageId, message)
  return node?.kind === 'assistant_message' ? node : null
}

/**
 * Whether the Host wrote the row: a Hive wake notice, a Change request watch's message or a failed Visualization check's.
 * Branching there must not offer its text as the user's; a watch's message quotes strangers, and
 * sent as the person's it would start a Run that does not know so (ADR 0101).
 */
function hostWroteMessage(
  metadata:
    | { hiveWake?: true; changeRequestWatch?: object; visualizationCheck?: object }
    | undefined,
) {
  return (
    metadata?.hiveWake === true ||
    metadata?.changeRequestWatch !== undefined ||
    metadata?.visualizationCheck !== undefined
  )
}

export function createBranchDraftSelectionFromNode(node: SessionTranscriptNode) {
  if (node.kind === 'user_message' && node.parentId) {
    const hostWritten = node.hiveWake || hostWroteMessage(node.message?.metadata)
    const text = node.message && !hostWritten ? getAgentMessageText(node.message).trim() : ''
    return {
      sourceNodeId: node.parentId,
      routeNodeId: node.parentId,
      ...(text ? { prefillText: text } : {}),
    }
  }

  return {
    sourceNodeId: node.id,
    routeNodeId: node.id,
  }
}

export function createBranchDraftSelection({
  messages,
  workspace,
  messageId,
}: CreateBranchDraftSelectionInput) {
  const message = messages.find((candidate) => candidate.id === messageId)
  const node = findTranscriptNode(workspace, messageId, message)

  if (message?.role === 'user' && node?.parentId) {
    const text = hostWroteMessage(message.metadata) ? '' : getUiMessageText(message).trim()
    return {
      sourceNodeId: node.parentId,
      routeNodeId: node.parentId,
      ...(text ? { prefillText: text } : {}),
    }
  }

  if (node) {
    return createBranchDraftSelectionFromNode(node)
  }

  // A visible live message can precede its canonical projection. In particular,
  // an unknown user-message parent is not the same as a real root user node.
  return null
}

export function shouldPromptForBranchSummary(
  workspace: SessionWorkspace | null,
  targetNodeId: SessionNodeId,
) {
  if (!workspace?.activeNodeId || workspace.activeNodeId === targetNodeId) {
    return false
  }

  const nodesById = new Map(workspace.tree.nodes.map((node) => [String(node.id), node]))
  const targetPathIds = pathToRootIds(nodesById, targetNodeId)
  let currentId: SessionNodeId | null = workspace.activeNodeId
  const visited = new Set<string>()

  while (currentId) {
    const currentKey: string = currentId
    if (targetPathIds.has(currentKey) || visited.has(currentKey)) {
      return false
    }
    visited.add(currentKey)

    const currentNode = nodesById.get(currentKey)
    if (!currentNode) {
      return false
    }
    if (isSummarizableAbandonedNode(currentNode)) {
      return true
    }

    currentId = currentNode.parentId
  }

  return false
}
