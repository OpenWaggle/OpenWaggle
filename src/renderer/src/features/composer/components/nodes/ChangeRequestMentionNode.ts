import {
  $applyNodeReplacement,
  DecoratorNode,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from 'lexical'
import type { ReactNode } from 'react'
import { createElement, lazy, Suspense } from 'react'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import type {
  ChangeRequestMention,
  ChangeRequestMentionState,
} from '@/features/change-request-links/model'

export type SerializedChangeRequestMentionNode = Spread<
  { url: string; number: number | null; title: string; state: ChangeRequestMentionState },
  SerializedLexicalNode
>

// The chip comes with the `#` list that inserts it, so the composer's first paint carries neither.
const ChangeRequestMentionChip = lazy(() =>
  loadSessionSummaryComponents().then((chunk) => ({ default: chunk.ChangeRequestMentionChip })),
)

/**
 * `!12` for a GitLab merge request's address (its `/-/merge_requests/` path, on any host), `#12`
 * for any other, as `changeRequestNumberText` writes it. Written out here: that module is a
 * chunk of its own, which this surface would then wait for (`renderer.chat-ready.requests`).
 */
function numberOfAddress(url: string, number: number) {
  const gitlab = /^https?:\/\/[^/]+\/(?:[^?#]*\/)?-\/merge_requests\/\d+(?:[/?#]|$)/u.test(url)
  return `${gitlab ? '!' : '#'}${String(number)}`
}

/**
 * A change request picked from the `#` list. The agent reads it as the request's web address, as
 * it reads a file chip as `@path`; the person sees its glyph, number and title.
 */
export class ChangeRequestMentionNode extends DecoratorNode<ReactNode> {
  __mention: ChangeRequestMention

  static override getType() {
    return 'change-request-mention'
  }

  static override clone(node: ChangeRequestMentionNode) {
    return new ChangeRequestMentionNode(node.__mention, node.__key)
  }

  constructor(mention: ChangeRequestMention, key?: NodeKey) {
    super(key)
    this.__mention = mention
  }

  override createDOM(_config: EditorConfig) {
    const span = document.createElement('span')
    span.style.display = 'inline'
    return span
  }

  override updateDOM() {
    return false
  }

  override exportDOM() {
    const element = document.createElement('span')
    element.textContent = this.__mention.url
    return { element }
  }

  static override importDOM() {
    return null
  }

  static override importJSON(serialized: SerializedChangeRequestMentionNode) {
    const { url, number, title, state } = serialized
    return $createChangeRequestMentionNode({ url, number, title, state })
  }

  override exportJSON() {
    return {
      ...super.exportJSON(),
      ...this.__mention,
      type: 'change-request-mention',
      version: 1,
    }
  }

  override getTextContent() {
    return this.__mention.url
  }

  override isInline() {
    return true
  }

  override decorate() {
    const { url, number } = this.__mention
    // The chip's number as the address's host writes it (`!2` on GitLab) while its chunk loads.
    const fallback = number === null ? 'Link' : numberOfAddress(url, number)
    const node: ReactNode = createElement(
      Suspense,
      { fallback },
      createElement(ChangeRequestMentionChip, { mention: this.__mention }),
    )
    return node
  }
}

export function $createChangeRequestMentionNode(mention: ChangeRequestMention) {
  return $applyNodeReplacement(new ChangeRequestMentionNode(mention))
}

export function $isChangeRequestMentionNode(
  node: LexicalNode | null | undefined,
): node is ChangeRequestMentionNode {
  return node instanceof ChangeRequestMentionNode
}
