import { ATTACHMENT } from '@shared/constants/resource-limits'
import type { ChatAttachmentPreview } from '@shared/types/chat-ui'
import { isTruncatedAttachmentText } from '@shared/utils/attachment-text'
import { Check, Copy, FileText, X } from 'lucide-react'
import { useId } from 'react'
import ReactMarkdown from 'react-markdown'
import { useCopyToClipboard } from '@/shared/hooks/useCopyToClipboard'
import { NonFetchingMarkdownImage } from '@/shared/lib/markdown-link-components'
import { safeMarkdownRehypePlugins, safeMarkdownUrlTransform } from '@/shared/lib/markdown-safety'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import {
  formatCompactByteSize,
  parseStructuredJsonObjectOrArray,
  summarizeStructuredJson,
} from '@/shared/lib/structured-json'
import { languageFromPath } from '@/shared/lib/syntax/language-registry'
import { createSyntaxMarkdownComponents } from '@/shared/lib/syntax/markdown-components'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { PlainTextBlock } from '@/shared/ui/PlainTextBlock'
import { StructuredJsonCard } from '@/shared/ui/StructuredJsonCard'
import { SyntaxBlock } from '@/shared/ui/SyntaxBlock'

const MARKDOWN_REMARK_PLUGINS = [remarkGfmParse]
const MARKDOWN_COMPONENTS = createSyntaxMarkdownComponents({
  img: NonFetchingMarkdownImage,
})

function isJsonAttachment(name: string, mimeType?: string) {
  const lowerName = name.toLowerCase()
  const lowerMime = mimeType?.toLowerCase() ?? ''
  return lowerName.endsWith('.json') || lowerMime.includes('json')
}

function isMarkdownAttachment(name: string, mimeType?: string) {
  const lowerName = name.toLowerCase()
  const lowerMime = mimeType?.toLowerCase() ?? ''
  return (
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.markdown') ||
    lowerName.endsWith('.mdx') ||
    lowerMime === 'text/markdown'
  )
}

function AttachmentPreviewBody({
  attachment,
  text,
  truncated,
}: {
  readonly attachment: ChatAttachmentPreview
  readonly text: string
  readonly truncated: boolean
}) {
  if (isJsonAttachment(attachment.name, attachment.mimeType)) {
    const parsed = truncated ? null : parseStructuredJsonObjectOrArray(text)
    if (parsed) {
      const { serialized, summary } = summarizeStructuredJson(parsed, text)
      return (
        <StructuredJsonCard
          value={parsed}
          serialized={serialized}
          summary={summary}
          alwaysExpanded
          bodyClassName="max-h-96"
        />
      )
    }
    return (
      <SyntaxBlock
        source={text}
        language="json"
        ariaLabel={attachment.name}
        wrap
        className="max-h-96"
      />
    )
  }

  if (isMarkdownAttachment(attachment.name, attachment.mimeType)) {
    return (
      <div className="prose prose-sm max-h-96 max-w-none overflow-auto rounded-lg border border-border bg-bg p-3 text-text-primary">
        <ReactMarkdown
          remarkPlugins={MARKDOWN_REMARK_PLUGINS}
          rehypePlugins={safeMarkdownRehypePlugins}
          urlTransform={safeMarkdownUrlTransform}
          components={MARKDOWN_COMPONENTS}
        >
          {text}
        </ReactMarkdown>
      </div>
    )
  }

  if (languageFromPath(attachment.name) !== 'text') {
    return (
      <SyntaxBlock
        source={text}
        path={attachment.name}
        ariaLabel={attachment.name}
        wrap
        className="max-h-96"
      />
    )
  }

  return (
    <PlainTextBlock reason="prose" ariaLabel={attachment.name} className="max-h-96">
      {text}
    </PlainTextBlock>
  )
}

function attachmentSubtitle(attachment: ChatAttachmentPreview) {
  const parts: string[] = []
  if (attachment.origin === 'auto-paste-text') {
    parts.push('Pasted text')
  }
  if (attachment.mimeType) {
    parts.push(attachment.mimeType)
  }
  if (typeof attachment.sizeBytes === 'number' && attachment.sizeBytes >= 0) {
    parts.push(formatCompactByteSize(attachment.sizeBytes))
  }
  return parts.join(' · ')
}

/** Modal preview for non-image message attachments backed by persisted `extractedText`. */
export function AttachmentPreviewModal({
  attachment,
  onClose,
}: {
  readonly attachment: ChatAttachmentPreview
  readonly onClose: () => void
}) {
  const headingId = useId()
  const { copied, copy } = useCopyToClipboard()
  const text = attachment.extractedText ?? ''
  const truncated = isTruncatedAttachmentText(text)
  const subtitle = attachmentSubtitle(attachment)

  return (
    <ModalDialog labelledBy={headingId} onClose={onClose} className="max-w-3xl p-0">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <FileText className="size-4 shrink-0 text-text-tertiary" />
          <div className="min-w-0">
            <h2 id={headingId} className="truncate text-sm font-semibold text-text-primary">
              {attachment.name}
            </h2>
            {subtitle ? <p className="truncate text-xs text-text-tertiary">{subtitle}</p> : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {text ? (
            <Button
              variant="secondary"
              size="xs"
              aria-label={`Copy ${attachment.name}`}
              onClick={() => copy(text)}
            >
              {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </Button>
          ) : null}
          <Button variant="ghost" size="icon-sm" aria-label="Close preview" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 p-4">
        {truncated ? (
          <div
            role="status"
            className="rounded-md border border-border-light bg-bg-tertiary px-3 py-2 text-xs text-text-secondary"
          >
            Showing the first {ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS.toLocaleString('en-US')}{' '}
            characters (truncated).
          </div>
        ) : null}
        <AttachmentPreviewBody attachment={attachment} text={text} truncated={truncated} />
      </div>
    </ModalDialog>
  )
}
