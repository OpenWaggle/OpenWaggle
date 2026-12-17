/**
 * The Memory markers a Session's transcript shows (#622 decision 20), read from the entries Memory
 * keeps in its Pi file: the opening a Run stored (the "notes loaded" line), the hidden message
 * that delivered a change made elsewhere (the "notes changed" divider), and a Run that could not
 * reach Memory (the warning above its reply). Each becomes a structural message carrying the
 * marker, as compaction summaries do, so the transcript places it where the entry stands.
 */
import {
  OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE,
  OPENWAGGLE_MEMORY_UNAVAILABLE_CUSTOM_TYPE,
  OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE,
} from '@shared/constants/memory'
import { Schema } from '@shared/schema'
import {
  loadedNoteEntrySchema,
  memoryOpeningSetCountSchema,
  notesChangedUpdateSchema,
} from '@shared/schemas/memory'
import type { Message } from '@shared/types/agent'
import { MessageId } from '@shared/types/brand'
import type { MemoryTranscriptMarker } from '@shared/types/memory'
import { Option } from 'effect'
import { parseJsonValue } from './json'

const MEMORY_CUSTOM_TYPE_PREFIX = 'openwaggle-memory-'

const decodeOpeningContent = Schema.decodeUnknownOption(
  Schema.Struct({
    customType: Schema.Literal(OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE),
    data: Schema.Struct({
      notes: Schema.Array(loadedNoteEntrySchema),
      sets: Schema.Array(memoryOpeningSetCountSchema),
    }),
  }),
)

const decodeUnavailableContent = Schema.decodeUnknownOption(
  Schema.Struct({
    customType: Schema.Literal(OPENWAGGLE_MEMORY_UNAVAILABLE_CUSTOM_TYPE),
    data: Schema.Struct({ reason: Schema.String, openingKept: Schema.Boolean }),
  }),
)

const decodeUpdateContent = Schema.decodeUnknownOption(
  Schema.Struct({
    customType: Schema.Literal(OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE),
    details: Schema.Struct({ updates: Schema.Array(notesChangedUpdateSchema) }),
  }),
)

/**
 * The marker a node's content holds, or null. An opening that loaded nothing and left nothing out,
 * or one stored before it kept its notes, shows nothing.
 */
function markerFromContent(content: unknown) {
  const opening = Option.getOrUndefined(decodeOpeningContent(content))
  if (opening) {
    const { notes, sets } = opening.data
    const shown = notes.length > 0 || sets.some((set) => set.overLimit > 0)
    return shown ? ({ kind: 'loaded', notes, sets } satisfies MemoryTranscriptMarker) : null
  }
  const unavailable = Option.getOrUndefined(decodeUnavailableContent(content))
  if (unavailable) {
    return { kind: 'unavailable', ...unavailable.data } satisfies MemoryTranscriptMarker
  }
  const update = Option.getOrUndefined(decodeUpdateContent(content))
  if (update && update.details.updates.length > 0) {
    return { kind: 'changed', updates: update.details.updates } satisfies MemoryTranscriptMarker
  }
  return null
}

/** The marker a custom node holds, or null; other nodes are not parsed. */
export function memoryMarkerOfNode(row: { readonly kind: string; readonly content_json: string }) {
  if (row.kind !== 'custom' || !row.content_json.includes(MEMORY_CUSTOM_TYPE_PREFIX)) return null
  const marker: MemoryTranscriptMarker | null = markerFromContent(parseJsonValue(row.content_json))
  return marker
}

/** Whether a node is Memory's opening entry with nothing to show, which the Session tree hides. */
export function isSilentMemoryOpeningNode(row: {
  readonly kind: string
  readonly content_json: string
}) {
  return (
    row.kind === 'custom' &&
    row.content_json.includes(OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE) &&
    memoryMarkerOfNode(row) === null
  )
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${String(count)} ${count === 1 ? one : many}`
}

/** A marker's line of text, for the Session tree's label and search. */
export function memoryMarkerText(marker: MemoryTranscriptMarker) {
  if (marker.kind === 'loaded') return `${plural(marker.notes.length, 'Personal note')} loaded`
  if (marker.kind === 'unavailable') return `Memory unavailable: ${marker.reason}`
  const counts = marker.updates.reduce(
    (total, update) => ({
      added: total.added + update.counts.added,
      changed: total.changed + update.counts.changed,
      removed: total.removed + update.counts.removed,
    }),
    { added: 0, changed: 0, removed: 0 },
  )
  const parts = [
    counts.added > 0 ? `${String(counts.added)} added` : null,
    counts.changed > 0 ? `${String(counts.changed)} changed` : null,
    counts.removed > 0 ? `${String(counts.removed)} removed` : null,
  ].filter((part) => part !== null)
  return `Notes changed · ${parts.join(' · ')}`
}

/**
 * Memory's opening is stored before the prompt its Run answers, so a Run's "Memory unavailable"
 * warning would show above the person's message; it belongs above the reply (#622 decision 20).
 */
export function unavailableWarningsAfterTheirPrompt(messages: Message[]) {
  for (let index = 0; index < messages.length - 1; index += 1) {
    const message = messages[index]
    const next = messages[index + 1]
    if (message?.metadata?.memory?.kind === 'unavailable' && next?.role === 'user') {
      messages[index] = next
      messages[index + 1] = message
      index += 1
    }
  }
  return messages
}

/** The structural message a Memory node stands in the transcript as, or null. */
export function hydrateMemoryMarkerMessage(row: {
  readonly id: string
  readonly kind: string
  readonly content_json: string
  readonly timestamp_ms: number
}) {
  const marker = memoryMarkerOfNode(row)
  if (!marker) return null
  return {
    id: MessageId(row.id),
    role: 'assistant',
    parts: [{ type: 'text', text: memoryMarkerText(marker) }],
    metadata: { memory: marker },
    createdAt: row.timestamp_ms,
  } satisfies Message
}
