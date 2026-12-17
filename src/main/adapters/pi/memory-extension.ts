/**
 * Memory's Pi adapter (#622 decision 13): puts the Run's notes in the opening of the Session as
 * one prompt section, tells an open Session when its notes changed elsewhere, and offers
 * OpenWaggle's note tools as Pi tools. The notes, the rules, the updates and the tools themselves
 * come from the application layer; nothing here decides what Memory a Run gets.
 *
 * The opening keeps the notes as they were when the Session started (decision 3): the first Run
 * with Memory stores the opening it used as a plain entry in the Session's Pi file, which Pi never
 * sends to the model, and every later Run opens with that entry, so a note saved since then does
 * not rewrite the opening and miss the provider's prompt cache. A Run whose notes could not be
 * loaded stores nothing, so a later Run can still open with them.
 *
 * A change arrives instead as a hidden conversation message before the Run's first message
 * (`durable-context-delivery.ts`, as Worker results reach a Queen). A compaction rebuilds the
 * opening with the current notes, since the provider reads everything again after it anyway: one
 * before the Run's first request (the threshold check at a Run's start, or a handoff computed while
 * the Session was idle) does it at once; one later in a Run leaves it to the next Run's start.
 */
import type { SessionEntry } from '@earendil-works/pi-coding-agent'
import {
  OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE,
  OPENWAGGLE_MEMORY_UNAVAILABLE_CUSTOM_TYPE,
  OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE,
} from '@shared/constants/memory'
import { Schema } from '@shared/schema'
import type {
  LoadedNoteEntry,
  MemoryOpeningSetCount,
  NotesChangedMessageDetails,
} from '@shared/types/memory'
import { Option } from 'effect'
import { Type } from 'typebox'
import type {
  AgentKernelMemoryOpening,
  AgentKernelMemoryTool,
  AgentKernelRunMemory,
  PendingMemoryUpdate,
} from '../../ports/agent-kernel-memory'
import { installDurableContextDelivery } from './durable-context-delivery'
import type { SynchronousExtensionFactory } from './synchronous-extension-factory'

/** Pi wraps each named section in a tag of the same name; Pi requires `[a-z][a-z0-9_-]*`. */
export const MEMORY_PROMPT_SECTION = 'openwaggle_memory'

type PiExtensionApi = Parameters<SynchronousExtensionFactory>[0]
type PromptSections = Record<string, string>

/**
 * The opening a Session started with. `notes` and `sets` are what the conversation's "notes loaded"
 * line shows; an entry stored before they were kept has only `text`.
 */
interface MemoryOpeningEntryData {
  readonly text: string
  readonly notes: readonly LoadedNoteEntry[]
  readonly sets: readonly MemoryOpeningSetCount[]
}

/** A Run that could not reach Memory, for the warning above its reply. */
interface MemoryUnavailableEntryData {
  readonly reason: string
  /** The Session kept the opening it stored earlier; only saving and searching failed. */
  readonly openingKept: boolean
}

const decodeOpeningEntry = Schema.decodeUnknownOption(Schema.Struct({ text: Schema.String }))

function storedOpening(entry: SessionEntry) {
  if (entry.type !== 'custom' || entry.customType !== OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE) {
    return undefined
  }
  return Option.getOrUndefined(decodeOpeningEntry(entry.data))?.text
}

/**
 * The opening this Session started with, the latest one on its branch; undefined when it has none
 * yet, or a compaction came after it, which a new opening replaces.
 */
function latestStoredOpening(branch: readonly SessionEntry[]) {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index]
    if (entry?.type === 'compaction') return undefined
    const text = entry ? storedOpening(entry) : undefined
    if (text !== undefined) return text
  }
  return undefined
}

function registerMemoryTool(pi: PiExtensionApi, tool: AgentKernelMemoryTool) {
  pi.registerTool({
    name: tool.name,
    label: tool.label,
    description: tool.description,
    promptSnippet: tool.promptSnippet,
    parameters: Type.Unsafe<unknown>(tool.parameters),
    async execute(_toolCallId, params) {
      const result = await tool.execute(params)
      return {
        content: [{ type: 'text', text: result.text }],
        details: result.details,
        ...(result.isError ? { isError: true } : {}),
      }
    },
  })
}

function updateMessage(updates: readonly PendingMemoryUpdate[]) {
  const details: NotesChangedMessageDetails = {
    updateIds: updates.map((update) => update.updateId),
    updates: updates.map((update) => update.details),
  }
  return {
    customType: OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE,
    content: updates.map((update) => update.text).join('\n\n'),
    display: true,
    details: { ...details },
  }
}

/**
 * Delivers the Run's note updates, or reports them covered when the Run gets a new opening: that
 * opening holds the notes as they are now. Each update is reported once.
 */
function installMemoryUpdates(pi: PiExtensionApi, memory: AgentKernelRunMemory) {
  const reported = new Set<string>()
  const report = (updateIds: readonly string[]) => {
    const fresh = updateIds.filter((updateId) => !reported.has(updateId))
    for (const updateId of fresh) reported.add(updateId)
    if (fresh.length > 0) memory.onPendingUpdatesDelivered?.(fresh)
  }
  const coveredByOpening = () => report(memory.pendingUpdates.map((update) => update.updateId))
  installDurableContextDelivery({
    pi,
    pendingItems: (context) => {
      if (latestStoredOpening(context.sessionManager.getBranch()) !== undefined) {
        return memory.pendingUpdates
      }
      coveredByOpening()
      return []
    },
    itemId: (update) => update.updateId,
    idsDetailKey: 'updateIds',
    customType: OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE,
    buildMessage: updateMessage,
    onDelivered: report,
  })
  return { coveredByOpening }
}

type LoadedOpening = Extract<AgentKernelMemoryOpening, { kind: 'loaded' }>

function storeOpening(pi: PiExtensionApi, opening: LoadedOpening) {
  pi.appendEntry<MemoryOpeningEntryData>(OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE, {
    text: opening.text,
    notes: opening.notes,
    sets: opening.sets,
  })
  return opening.text
}

function sessionOpening(
  pi: PiExtensionApi,
  branch: readonly SessionEntry[],
  loaded: AgentKernelMemoryOpening,
) {
  const stored = latestStoredOpening(branch)
  if (loaded.kind === 'unavailable') {
    pi.appendEntry<MemoryUnavailableEntryData>(OPENWAGGLE_MEMORY_UNAVAILABLE_CUSTOM_TYPE, {
      reason: loaded.reason,
      openingKept: stored !== undefined,
    })
  }
  if (stored !== undefined) return stored
  if (loaded.kind === 'unavailable') return ''
  return storeOpening(pi, loaded)
}

/** The section's own tag, opening or closing, with any spaces or case a model would still read. */
const MEMORY_SECTION_TAG = new RegExp(`<(\\s*/?\\s*${MEMORY_PROMPT_SECTION})`, 'giu')

/**
 * The opening with every `<openwaggle_memory>` or `</openwaggle_memory>` a note holds made plain
 * text (`&lt;`), so a note cannot end the section early and write the rest of itself as the
 * system prompt. It is done here, where the section is set, rather than by refusing the tag when a
 * note is saved: notes also come from other tools, a hand edit or a synced folder, and an opening a
 * Session stored before this change is set through here too. Other tags in a note stay as written.
 */
function neutralizedMemorySection(opening: string) {
  return opening.replace(MEMORY_SECTION_TAG, '&lt;$1')
}

function setMemorySection(sections: PromptSections, opening: string) {
  if (opening) sections[MEMORY_PROMPT_SECTION] = neutralizedMemorySection(opening)
  else delete sections[MEMORY_PROMPT_SECTION]
}

export function createMemoryExtension(memory: AgentKernelRunMemory) {
  return ((pi) => {
    for (const tool of memory.tools) registerMemoryTool(pi, tool)
    const updates = installMemoryUpdates(pi, memory)
    let opening: string | undefined
    // The sections Pi sends with the Run's first request, until that request starts.
    let sectionsBeforeFirstRequest: PromptSections | undefined
    pi.on('before_agent_start', (event, ctx) => {
      opening ??= sessionOpening(pi, ctx.sessionManager.getBranch(), memory.opening)
      setMemorySection(event.systemPromptOptions.sections, opening)
      sectionsBeforeFirstRequest = event.systemPromptOptions.sections
      return undefined
    })
    pi.on('turn_start', () => {
      sectionsBeforeFirstRequest = undefined
    })
    pi.on('session_compact', () => {
      if (!sectionsBeforeFirstRequest || memory.opening.kind !== 'loaded') return
      opening = storeOpening(pi, memory.opening)
      setMemorySection(sectionsBeforeFirstRequest, opening)
      updates.coveredByOpening()
    })
  }) satisfies SynchronousExtensionFactory
}
