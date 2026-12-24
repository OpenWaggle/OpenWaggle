import { createContext, type ReactNode } from 'react'

/** Renders a comment's Markdown text. */
export type InspectorMarkdown = (text: string) => ReactNode

function plainText(text: string) {
  return <p className="whitespace-pre-wrap break-words text-sm text-text-secondary">{text}</p>
}

/*
 * The inspector's chunk reaches no Markdown module itself: a new chunk that imports the Markdown
 * stack splits it out of the chunk the chat surface shares, which costs the chat surface bytes
 * (renderer.chat-surface.bytes). The loader in the feature's `index.tsx` passes `ChangeRequestMarkdown` from a
 * chunk that already holds the stack, and this context hands it to the comments.
 */
export const InspectorMarkdownContext = createContext<InspectorMarkdown>(plainText)
