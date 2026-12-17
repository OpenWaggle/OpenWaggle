/**
 * What a Run's Agent harness gets from Memory (#622 decision 13), harness-neutral: text for the
 * start of the Session, the note tools to offer the agent, and the updates to add to the running
 * conversation. Each harness adapter needs only these three abilities.
 */
import type {
  LoadedNoteEntry,
  MemoryOpeningSetCount,
  NotesChangedUpdate,
  NoteToolDetails,
} from '@shared/types/memory'

export type { MemoryOpeningSetCount }

interface MemoryToolStringSchema {
  readonly type: 'string'
  readonly enum?: readonly string[]
  readonly minLength?: number
  readonly maxLength?: number
}

/** One argument of a note tool, as JSON Schema: a string, an integer, or a list of strings. */
export type MemoryToolPropertySchema =
  | (MemoryToolStringSchema & { readonly description: string })
  | {
      readonly type: 'integer'
      readonly description: string
      readonly minimum?: number
      readonly maximum?: number
    }
  | {
      readonly type: 'array'
      readonly description: string
      readonly items: MemoryToolStringSchema
      readonly maxItems?: number
    }

/** A note tool's arguments, as the JSON Schema object every harness accepts. */
export interface MemoryToolParameterSchema {
  readonly type: 'object'
  readonly properties: Readonly<Record<string, MemoryToolPropertySchema>>
  readonly required: readonly string[]
  readonly additionalProperties: false
}

export interface AgentKernelMemoryToolResult {
  /** What the model reads. */
  readonly text: string
  /** What the conversation shows; null when nothing was written and the user declined nothing. */
  readonly details: NoteToolDetails | null
  /** The tool did not do what was asked; the Run carries on and the agent tells the user. */
  readonly isError?: true
}

/** A note tool OpenWaggle offers the agent. It validates its own arguments. */
export interface AgentKernelMemoryTool {
  readonly name: string
  readonly label: string
  readonly description: string
  /** One line for the harness's list of tools. */
  readonly promptSnippet: string
  readonly parameters: MemoryToolParameterSchema
  /** Never rejects: a failure is a result with `isError`, so it never blocks the reply. */
  readonly execute: (args: unknown) => Promise<AgentKernelMemoryToolResult>
}

/**
 * The notes for the opening of the Session. `loaded` text may be empty (no notes). The opening
 * keeps the notes as they were when the Session started (decision 3), so a harness that already
 * gave this Session an opening keeps that one. `unavailable`: the provider could not be read; the
 * Run carries on without notes.
 */
export type AgentKernelMemoryOpening =
  | {
      readonly kind: 'loaded'
      readonly text: string
      /** One entry per set the Run reads, in the order of the opening. */
      readonly sets: readonly MemoryOpeningSetCount[]
      /** The notes `text` lists, for the conversation's "notes loaded" line. */
      readonly notes: readonly LoadedNoteEntry[]
    }
  | { readonly kind: 'unavailable'; readonly reason: string }

/**
 * A change to the notes made elsewhere, for the running conversation (decision 3): `text` is what
 * the model reads, `details` what the conversation shows. Its ID is stable while the change is
 * pending, so a harness recognises one it already delivered.
 */
export interface PendingMemoryUpdate {
  readonly updateId: string
  readonly text: string
  readonly details: NotesChangedUpdate
}

export interface AgentKernelRunMemory {
  readonly opening: AgentKernelMemoryOpening
  readonly tools: readonly AgentKernelMemoryTool[]
  /**
   * Delivered as a hidden message before the Run's first message. A harness that gives this Run a
   * new opening (the Session's first, or one rebuilt after a compaction) has the current notes in
   * it already, so it reports the updates delivered without sending them.
   */
  readonly pendingUpdates: readonly PendingMemoryUpdate[]
  /** Once per update, when the conversation holds it or a new opening covers it. */
  readonly onPendingUpdatesDelivered?: (updateIds: readonly string[]) => void
}
