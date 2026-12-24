import { type ComponentPropsWithoutRef, createContext, use } from 'react'
import type { ExtraProps } from 'react-markdown'
import { NonFetchingMarkdownImage } from '@/shared/lib/markdown-link-components'
import type { MarkdownImages } from './inspector-markdown'

/** How the Markdown's images draw; none (a plain Markdown body) names each image unfetched. */
export const MarkdownImagesContext = createContext<MarkdownImages | null>(null)

/** Markdown's `img`: drawn by the body that passed its images, otherwise named and never fetched. */
export function ChangeRequestMarkdownImage({
  src,
  alt,
}: ComponentPropsWithoutRef<'img'> & ExtraProps) {
  const images = use(MarkdownImagesContext)
  if (images === null || typeof src !== 'string' || src.length === 0) {
    return <NonFetchingMarkdownImage alt={alt} />
  }
  return images({ source: src, alt: alt ?? '' })
}
