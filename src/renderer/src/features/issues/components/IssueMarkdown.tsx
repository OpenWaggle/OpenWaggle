import { type ComponentPropsWithoutRef, createContext, use, useRef } from 'react'
import ReactMarkdown, { type ExtraProps } from 'react-markdown'
import { useIssueImage } from '@/queries/issue-page-cache'
import { useNearViewport } from '@/shared/hooks/useNearViewport'
import { cn } from '@/shared/lib/cn'
import { NonFetchingMarkdownImage } from '@/shared/lib/markdown-link-components'
import { safeMarkdownRehypePlugins, safeMarkdownUrlTransform } from '@/shared/lib/markdown-safety'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import { createSyntaxMarkdownComponents } from '@/shared/lib/syntax/markdown-components'
import { httpsUrlOrNull } from '../lib/issue-presentation'

const MAX_IMAGE_URL_LENGTH = 4096

export interface IssueImageSubject {
  readonly url: string
  readonly site: string
  readonly subjectId: string | null
  readonly readable: boolean
}

const IssueImageSubjectContext = createContext<IssueImageSubject | null>(null)

function IssueImageRefusal({
  alt,
  subject,
  reason,
}: {
  readonly alt: string
  readonly subject: IssueImageSubject
  readonly reason: string | null
}) {
  const safeHref = httpsUrlOrNull(subject.url)
  return (
    <span
      className="inline-flex flex-wrap items-baseline gap-x-1.5 text-text-tertiary"
      title={reason ?? undefined}
    >
      <span>{alt.length > 0 ? `[Image: ${alt}]` : '[Image]'}</span>
      {safeHref === null ? null : (
        <a href={safeHref} target="_blank" rel="noopener noreferrer nofollow">
          See it on {subject.site}
        </a>
      )}
    </span>
  )
}

function ProxiedIssueImage({
  subject,
  source,
  alt,
}: {
  readonly subject: IssueImageSubject
  readonly source: string
  readonly alt: string
}) {
  const place = useRef<HTMLSpanElement>(null)
  const near = useNearViewport(place)
  const { outcome } = useIssueImage(subject.url, near ? source : null, subject.subjectId)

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
  if (!outcome.ok) return <IssueImageRefusal alt={alt} subject={subject} reason={outcome.message} />
  if (outcome.value.status === 'refused') {
    return <IssueImageRefusal alt={alt} subject={subject} reason={outcome.value.message} />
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

function IssueMarkdownImg({ src, alt }: ComponentPropsWithoutRef<'img'> & ExtraProps) {
  const subject = use(IssueImageSubjectContext)
  if (subject === null || typeof src !== 'string' || src.length === 0) {
    return <NonFetchingMarkdownImage alt={alt} />
  }
  const safeSource = src.length <= MAX_IMAGE_URL_LENGTH ? httpsUrlOrNull(src) : null
  if (!subject.readable || safeSource === null) {
    return <IssueImageRefusal alt={alt ?? ''} subject={subject} reason={null} />
  }
  return <ProxiedIssueImage subject={subject} source={safeSource} alt={alt ?? ''} />
}

const ISSUE_MARKDOWN_COMPONENTS = createSyntaxMarkdownComponents({
  img: IssueMarkdownImg,
})
const REMARK_PLUGINS = [remarkGfmParse]

/**
 * CSP-safe Markdown renderer for the Issues page: never emits raw remote `<img>` tags. When given
 * an `imageSubject` whose host supports image proxying, images load through `section: 'image'` as
 * `data:` URLs; otherwise images render as non-fetching placeholders.
 */
export function IssueMarkdown({
  children,
  className,
  imageSubject = null,
}: {
  readonly children: string
  readonly className?: string
  readonly imageSubject?: IssueImageSubject | null
}) {
  return (
    <div className={cn('prose prose-invert text-sm text-text-secondary', className)}>
      <IssueImageSubjectContext value={imageSubject}>
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={safeMarkdownRehypePlugins}
          urlTransform={safeMarkdownUrlTransform}
          components={ISSUE_MARKDOWN_COMPONENTS}
        >
          {children}
        </ReactMarkdown>
      </IssueImageSubjectContext>
    </div>
  )
}
