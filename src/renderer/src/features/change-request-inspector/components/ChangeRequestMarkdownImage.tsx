import { type RefObject, useEffect, useRef, useState } from 'react'
import { useChangeRequestImage } from '@/queries/change-request-page-sections'
import type { MarkdownImages, MarkdownSubject } from './inspector-markdown'

/*
 * The images of a comment or the description, read through the Host as they come near the view.
 * They draw from here, the tab bodies' chunk, and reach the Markdown through `MarkdownImages`: the
 * Markdown's own chunk reaching the read hooks or the Markdown link made the chat surface load
 * more (renderer.chat-surface.bytes), so this file imports neither.
 */

/** An image starts reading this far before it scrolls into view. */
const NEAR_VIEW_MARGIN = '200px'

/** True once the element came near the view; without an observer, at once. */
function useNearView(element: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const target = element.current
    if (near || target === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setNear(true)
        observer.disconnect()
      },
      { rootMargin: NEAR_VIEW_MARGIN },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [element, near])
  return near
}

function ImageRefusal({
  alt,
  subject,
  reason,
}: {
  readonly alt: string
  readonly subject: MarkdownSubject
  /** Why the Host did not fetch it; null where the host's images are not read at all. */
  readonly reason: string | null
}) {
  return (
    <span
      className="inline-flex flex-wrap items-baseline gap-x-1.5 text-text-tertiary"
      title={reason ?? undefined}
    >
      <span>{alt.length > 0 ? `[Image: ${alt}]` : '[Image]'}</span>
      {/* Opens as the Markdown's own links do. */}
      <a href={subject.page} target="_blank" rel="noopener noreferrer nofollow">
        See it on {subject.site}
      </a>
    </span>
  )
}

/**
 * One image: a box of an image's place until it comes near the view and while the Host reads it
 * (the Host fetches only what the text shows, from hosts it allows, and answers a `data:` URL),
 * then the image, or its alt text with a link to the provider's page when the Host refuses it.
 */
function SubjectImage({
  subject,
  source,
  alt,
}: {
  readonly subject: MarkdownSubject
  readonly source: string
  readonly alt: string
}) {
  const place = useRef<HTMLSpanElement>(null)
  const near = useNearView(place)
  const { outcome } = useChangeRequestImage(subject.url, near ? source : null, subject.subjectId)
  if (outcome === null) {
    return (
      <span
        ref={place}
        role="img"
        aria-label={alt.length > 0 ? `Reading the image ${alt}` : 'Reading an image'}
        aria-busy="true"
        className="inline-block aspect-video w-full max-w-sm rounded-md border border-border bg-bg-hover align-top"
      />
    )
  }
  if (!outcome.ok) return <ImageRefusal alt={alt} subject={subject} reason={outcome.message} />
  if (outcome.value.status === 'refused') {
    return <ImageRefusal alt={alt} subject={subject} reason={outcome.value.message} />
  }
  return (
    <img
      src={outcome.value.dataUrl}
      alt={alt}
      className="inline-block h-auto max-w-full rounded-md"
      draggable={false}
    />
  )
}

/**
 * The images of the text `subject` names, for `InspectorMarkdown`. Where the host's images cannot
 * be read (`capabilities.images`), each is named, never fetched, with a link to see it on the host.
 */
export function subjectImages(subject: MarkdownSubject, readable: boolean) {
  const images: MarkdownImages = readable
    ? ({ source, alt }) => <SubjectImage subject={subject} source={source} alt={alt} />
    : ({ alt }) => <ImageRefusal alt={alt} subject={subject} reason={null} />
  return images
}
