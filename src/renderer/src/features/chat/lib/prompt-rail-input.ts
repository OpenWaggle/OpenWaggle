import type { TranscriptRemoteHistory } from './transcript-remote-history'
import type { TranscriptViewportSession } from './transcript-viewport-session'
import type { ChatRow, MessageChatRow } from './types-chat-row'

/**
 * What the rail takes from the chat surface as values instead of importing it (ADR 0075).
 *
 * The rail is a lazy chunk. A module it imports that the chat surface also loads leaves the chat
 * surface's chunk for a chunk of its own, and every such chunk is one more request before a chat
 * is ready: nine of them, when the rail first imported what it needed. So the rail's files import
 * types from the chat surface and nothing else, which
 * `scripts/__tests__/renderer-prompt-rail-chunk-imports.unit.test.ts` checks.
 */
export interface PromptRailHost {
  /** Prompts below which the rail is not worth its space. */
  readonly minPrompts: number
  /** Where a row the reader jumped to lands, below the top of the viewport. */
  readonly landingTop: number
  /** How long a jump may wait for its row: the Host may have to read older history first. */
  readonly arrivalGraceMs: number
  readonly rowKeyAttribute: string
  /** How a text part that stands for an attachment starts; the attachment's name follows. */
  readonly attachmentPrefix: string
  readonly firstRowIndexBelow: (rows: ArrayLike<HTMLElement>, top: number) => number
  readonly isPromptRow: (row: ChatRow) => row is MessageChatRow
}

/** What the prompt rail reads of the transcript it navigates (ADR 0075). */
export interface PromptRailInput {
  readonly rows: readonly ChatRow[]
  /** One per row, aligned with `rows`. */
  readonly keys: readonly string[]
  readonly session: TranscriptViewportSession
  /** History the Host still holds above the loaded rows, whose prompts the rail lists too. */
  readonly remoteHistory: TranscriptRemoteHistory | null
  readonly host: PromptRailHost
}

/** What the viewport hands the rail's slot: its own input, read for the rows and their history. */
export interface PromptRailSlotInput {
  readonly input: {
    readonly rows: readonly ChatRow[]
    readonly remoteHistory?: TranscriptRemoteHistory | null
  }
  readonly keys: readonly string[]
  readonly session: TranscriptViewportSession
}

/** The marker a preview is shown for, and where its middle sits below the top of the rail. */
export interface PromptRailActive {
  readonly index: number
  readonly top: number
}

/** The React state the rail keeps: everything else is written to the markers directly. */
export interface PromptRailView {
  readonly setShown: (shown: boolean) => void
  readonly setActive: (active: PromptRailActive | null) => void
}

/** What the rail needs of the transcript viewport it navigates (`TranscriptViewportSession`). */
export interface PromptRailTranscript {
  readonly scroller: HTMLElement | null
  readonly content: HTMLElement | null
  /** The content column without its end space, which the viewport resizes as it lays out. */
  readonly rows: HTMLElement | null
  navigateTo(key: string, smooth: boolean): void
  resolveKey(key: string): string
  wheel(deltaY: number): void
}

/** The parts of the DOM events the rail reads, so its tests can send them without a browser. */
export interface PointerInput {
  readonly pointerId: number
  readonly button: number
  readonly buttons: number
  readonly clientY: number
}

export interface KeyInput {
  readonly key: string
  readonly target: EventTarget
  preventDefault(): void
}

export interface WheelInput {
  readonly deltaY: number
  /** `WheelEvent.deltaMode`: 0 for pixels, 1 for lines, 2 for pages. */
  readonly deltaMode: number
}
