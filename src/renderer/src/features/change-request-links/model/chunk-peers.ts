import type { SessionId } from '@shared/types/brand'
import type { QueryClient } from '@tanstack/react-query'
import type { LexicalEditor, LexicalNode } from 'lexical'
import type { ComponentType, ReactNode } from 'react'
import type { useMenuKeyboard } from '@/shared/hooks/useMenuKeyboard'
import type { useTopLayerPopover } from '@/shared/hooks/useTopLayerPopover'
import type { ContextMenu } from '@/shared/ui/ContextMenu'
import type { ChangeRequestMention } from './change-request-mention'

/*
 * The change request chunk loads on first use and imports no module the first load or the chat
 * surface has: one it imported would leave their chunks for one of its own, one more request
 * before every chat is ready (performance.md). Those it needs come in from the code that opens it.
 */

/** Where a caret-anchored list hangs: the caret's top-left in the window. */
export interface MentionAnchor {
  readonly top: number
  readonly left: number
}

/** The trigger the person typed, as the composer found it. */
export interface MentionQuery {
  readonly trigger: '@' | '#'
  readonly query: string
  readonly startOffset: number
}

export interface MentionKeyboardInput<Item> {
  readonly editor: LexicalEditor
  readonly isOpen: boolean
  readonly suggestions: readonly Item[]
  readonly highlightIndex: number
  readonly setHighlightIndex: (updater: (currentIndex: number) => number) => void
  readonly onSelect: (item: Item) => void
  readonly onClose: () => void
  /**
   * Set while the list is still loading: Enter with nothing to pick calls it and waits, rather
   * than sending a half-typed `#12`. Unset, that Enter sends.
   */
  readonly holdEnter?: () => void
}

export interface MentionSelectionInput<Item> {
  readonly editor: LexicalEditor
  readonly match: MentionQuery | null
  readonly onClose: () => void
  /** The chip a picked item becomes; called inside the editor's update. */
  readonly createNode: (item: Item) => LexicalNode
}

export interface MentionPanelProps {
  readonly position: MentionAnchor
  readonly highlightIndex: number
  readonly onClose: () => void
  readonly children: ReactNode
}

/** The composer's side of the `#` list: its panel, its keys and the chip a pick becomes. */
export interface ChangeRequestMentionPeers {
  readonly MentionPanel: ComponentType<MentionPanelProps>
  readonly useMentionKeyboard: <Item>(input: MentionKeyboardInput<Item>) => void
  readonly useMentionSelection: <Item>(input: MentionSelectionInput<Item>) => (item: Item) => void
  readonly createMentionNode: (mention: ChangeRequestMention) => LexicalNode
  /** Presses Enter in the editor again: a held Enter that found nothing to pick sends the draft. */
  readonly pressEnter: (editor: LexicalEditor) => void
}

export interface ChangeRequestMentionTypeaheadProps {
  readonly editor: LexicalEditor
  readonly match: MentionQuery
  readonly position: MentionAnchor
  readonly projectPath: string
  readonly sessionId: SessionId | null
  readonly onClose: () => void
  readonly peers: ChangeRequestMentionPeers
}

/** The transcript's side of a request link: its card placement and its menu. */
export interface TranscriptLinkPeers {
  readonly useTopLayerPopover: typeof useTopLayerPopover
  readonly useMenuKeyboard: typeof useMenuKeyboard
  readonly ContextMenu: typeof ContextMenu
}

/** The Session a transcript belongs to, as its change request links need it. */
export interface ChangeRequestLinkSession {
  /** Null for a draft that is not a Session yet: its links preview but cannot be linked. */
  readonly sessionId: SessionId | null
  readonly projectPath: string | null
  /** Opens the Change request inspector beside the chat; null where the surface has none. */
  readonly openInInspector: ((url: string) => void) | null
}

/** What a sent message's `#` chips are linked with, once it is delivered. */
export interface MentionLinkPeers {
  /** The Session the message went to, or null when that is no longer known. */
  readonly deliveredTo: () => SessionId | null
  /** The window's query client, whose Session links are reread after one was added. */
  readonly queryClient: QueryClient
}
