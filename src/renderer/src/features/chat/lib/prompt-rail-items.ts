import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionWorkspace } from '@shared/types/session'
import type { PromptRailHost } from './prompt-rail-input'
import { plainPreview } from './prompt-rail-preview-text'
import type { TranscriptRemoteHistory } from './transcript-remote-history'
import type { ChatRow } from './types-chat-row'

/**
 * A prompt above the loaded rows, as the Session tree names it: the tree carries every node of the
 * path with the start of its text, so the rail lists a long Session's whole history without
 * reading it (ADR 0075).
 */
export interface EarlierPrompt {
  /** The key its row has once the Host's older history is read. */
  readonly key: string
  readonly label: string
  /** The start of the last answer before the next prompt, when the tree holds one. */
  readonly reply: string
}

export interface PromptPreview {
  readonly label: string
  readonly reply: string
}

const NO_EARLIER_PROMPTS: readonly EarlierPrompt[] = []
const earlierPromptsByWorkspace = new WeakMap<SessionWorkspace, readonly EarlierPrompt[]>()

function readEarlierPrompts(history: TranscriptRemoteHistory) {
  const nodes = new Map(history.workspace.tree.nodes.map((node) => [String(node.id), node]))
  const prompts: { key: string; label: string; reply: string }[] = []
  for (const id of history.earlierNodeIds()) {
    const node = nodes.get(id)
    if (node?.kind === 'user_message' && !node.hiveWake) {
      prompts.push({ key: `message:${id}`, label: node.preview ?? '', reply: '' })
      continue
    }
    const prompt = prompts.at(-1)
    if (prompt && node?.kind === 'assistant_message' && node.preview) prompt.reply = node.preview
  }
  return prompts
}

/** The prompts of the displayed path above the loaded window. Read once per loaded workspace. */
export function earlierPrompts(history: TranscriptRemoteHistory | null) {
  if (!history) return NO_EARLIER_PROMPTS
  const cached = earlierPromptsByWorkspace.get(history.workspace)
  if (cached) return cached
  const prompts: readonly EarlierPrompt[] = readEarlierPrompts(history)
  earlierPromptsByWorkspace.set(history.workspace, prompts)
  return prompts
}

/**
 * Row keys of every prompt the user wrote on the displayed path, oldest first: the ones the Host
 * still holds, then the loaded rows'. A prompt both name is a loaded row.
 */
export function promptRailKeys(
  earlier: readonly EarlierPrompt[],
  rows: readonly ChatRow[],
  keys: readonly string[],
  host: PromptRailHost,
) {
  const loaded: string[] = []
  const held = earlier.length > 0 ? new Set<string>() : null
  for (const [index, row] of rows.entries()) {
    const key = keys[index]
    if (key === undefined || !host.isPromptRow(row)) continue
    loaded.push(key)
    if (!held) continue
    held.add(key)
    const nodeId = row.message.metadata?.sessionNodeId
    if (nodeId) held.add(`message:${nodeId}`)
  }
  if (!held) return loaded
  return [...earlier.flatMap((prompt) => (held.has(prompt.key) ? [] : [prompt.key])), ...loaded]
}

function lastText(message: UIMessage) {
  for (let index = message.parts.length - 1; index >= 0; index -= 1) {
    const part = message.parts[index]
    if (part?.type === 'text' && part.content.trim()) return part.content
  }
  return ''
}

function replyText(row: ChatRow) {
  if (row.type === 'message') return row.message.role === 'assistant' ? lastText(row.message) : ''
  if (row.type !== 'waggle-turn') return ''
  for (let index = row.messages.length - 1; index >= 0; index -= 1) {
    const nested = row.messages[index]
    const text = nested ? lastText(nested.message) : ''
    if (text) return text
  }
  return ''
}

/** The last answer from `from` up to the next prompt: what the turn ended on. */
function replyFrom(rows: readonly ChatRow[], from: number, host: PromptRailHost) {
  let reply = ''
  for (let index = from; index < rows.length; index += 1) {
    const row = rows[index]
    if (row === undefined || host.isPromptRow(row)) break
    reply = replyText(row) || reply
  }
  return plainPreview(reply)
}

/** A prompt's own text, or the names of its attachments when it has none. */
function promptLabel(message: UIMessage, attachmentPrefix: string) {
  const texts: string[] = []
  const attachments: string[] = []
  for (const part of message.parts) {
    if (part.type !== 'text') continue
    if (!part.content.startsWith(attachmentPrefix)) {
      texts.push(part.content)
      continue
    }
    const [name] = part.content.slice(attachmentPrefix.length).split('\n')
    if (name) attachments.push(name)
  }
  return plainPreview(texts.join('\n')) || attachments.join(', ')
}

/**
 * What the rail shows for a prompt: its text and how its turn ended, as plain text. Read when a
 * marker is pointed at, never for the whole rail: the last reply changes with every stream event.
 */
export function promptPreview(input: {
  readonly key: string
  readonly earlier: readonly EarlierPrompt[]
  readonly rows: readonly ChatRow[]
  readonly keys: readonly string[]
  readonly host: PromptRailHost
}) {
  const { key, earlier, rows, host } = input
  const index = input.keys.indexOf(key)
  const row = rows[index]
  if (row && host.isPromptRow(row)) {
    return {
      label: promptLabel(row.message, host.attachmentPrefix),
      reply: replyFrom(rows, index + 1, host),
    } satisfies PromptPreview
  }
  const prompt = earlier.find((candidate) => candidate.key === key)
  // The newest earlier prompt's turn runs on into the loaded rows, where its answer ends.
  const runsOn = prompt !== undefined && prompt === earlier.at(-1)
  return {
    label: plainPreview(prompt?.label ?? ''),
    reply: (runsOn ? replyFrom(rows, 0, host) : '') || plainPreview(prompt?.reply ?? ''),
  } satisfies PromptPreview
}
