import { createContext, type ReactNode } from 'react'

/**
 * Whose text a Markdown body is, so its images can be read: the request's URL, the comment's id
 * (absent for the request's description), and the provider's page that shows the text with the
 * provider's name, which an image the Host does not fetch links to.
 */
export interface MarkdownSubject {
  readonly url: string
  readonly subjectId?: string
  readonly page: string
  readonly site: string
}

/** Draws one image of a body's Markdown (`subjectImages` reads it for the body's subject). */
export type MarkdownImages = (image: { readonly source: string; readonly alt: string }) => ReactNode

/**
 * Renders a comment's or the description's Markdown text, with its images; null names each image
 * and fetches none (a host OpenWaggle reads no images from).
 */
export type InspectorMarkdown = (text: string, images: MarkdownImages | null) => ReactNode

function plainText(text: string) {
  return <p className="whitespace-pre-wrap break-words text-sm text-text-secondary">{text}</p>
}

/*
 * The inspector's chunk reaches no Markdown module itself: a new chunk that imports the Markdown
 * stack splits it out of the chunk the chat surface shares, which costs the chat surface bytes
 * (renderer.chat-surface.bytes). The loader in the feature's `index.tsx` passes `ChangeRequestMarkdown` from a
 * chunk that already holds the stack, and this context hands it to the comments. The images go
 * the other way: the bodies pass them in, so the Markdown's chunk reaches no read hook.
 */
export const InspectorMarkdownContext = createContext<InspectorMarkdown>(plainText)
