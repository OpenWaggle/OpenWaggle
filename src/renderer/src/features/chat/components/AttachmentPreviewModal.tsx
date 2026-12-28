import type { ChatAttachmentPreview } from '@shared/types/chat-ui'
import { useEffect, useId, useState } from 'react'
import {
  formatCompactByteSize,
  parseStructuredJsonObjectOrArray,
  type StructuredJsonViewMode,
  summarizeStructuredJson,
} from '@/shared/lib/structured-json'
import type { UserMessagePreviewHost } from '../lib/user-message-preview-host-types'
import { JsonViewModeSwitch, UserMessageJsonBody } from './UserMessageJsonCard'

const COPY_FEEDBACK_MS = 1_500
const PREVIEW_BODY_MAX_HEIGHT_CLASS =
  'max-h-(--attachment-preview-max-height) [--attachment-preview-max-height:75vh]'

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

function parseJsonAttachment(attachment: ChatAttachmentPreview, text: string, truncated: boolean) {
  if (truncated || !isJsonAttachment(attachment.name, attachment.mimeType)) return null
  const value = parseStructuredJsonObjectOrArray(text)
  if (!value) return null
  const { serialized, summary } = summarizeStructuredJson(value, text)
  return { value, serialized, summary }
}

function AttachmentPreviewBody({
  attachment,
  displayText,
  parsedJson,
  jsonMode,
  host,
}: {
  readonly attachment: ChatAttachmentPreview
  readonly displayText: string
  readonly parsedJson: ReturnType<typeof parseJsonAttachment>
  readonly jsonMode: StructuredJsonViewMode
  readonly host: UserMessagePreviewHost
}) {
  const { PlainTextBlock, SyntaxBlock, cn } = host

  if (parsedJson) {
    return (
      <UserMessageJsonBody
        mode={jsonMode}
        value={parsedJson.value}
        serialized={parsedJson.serialized}
        host={host}
        ariaLabel={attachment.name}
        treeClassName={cn(PREVIEW_BODY_MAX_HEIGHT_CLASS, 'bg-bg p-4')}
        sourceClassName={cn(PREVIEW_BODY_MAX_HEIGHT_CLASS, 'rounded-none border-0 p-4')}
      />
    )
  }

  if (isJsonAttachment(attachment.name, attachment.mimeType)) {
    return (
      <SyntaxBlock
        source={displayText}
        language="json"
        ariaLabel={attachment.name}
        wrap
        showLineNumbers
        className={cn(PREVIEW_BODY_MAX_HEIGHT_CLASS, 'rounded-none border-0')}
      />
    )
  }

  if (isMarkdownAttachment(attachment.name, attachment.mimeType)) {
    return (
      <div
        className={cn(
          'prose max-w-none overflow-auto bg-bg p-5 text-text-primary *:first:mt-0',
          PREVIEW_BODY_MAX_HEIGHT_CLASS,
        )}
      >
        {host.renderMarkdown(displayText)}
      </div>
    )
  }

  if (host.languageFromPath(attachment.name) !== 'text') {
    return (
      <SyntaxBlock
        source={displayText}
        path={attachment.name}
        ariaLabel={attachment.name}
        wrap
        showLineNumbers
        className={cn(PREVIEW_BODY_MAX_HEIGHT_CLASS, 'rounded-none border-0')}
      />
    )
  }

  return (
    <PlainTextBlock
      reason="prose"
      ariaLabel={attachment.name}
      className={cn(PREVIEW_BODY_MAX_HEIGHT_CLASS, 'rounded-none bg-bg p-4')}
    >
      {displayText}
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
  host,
  onClose,
}: {
  readonly attachment: ChatAttachmentPreview
  readonly host: UserMessagePreviewHost
  readonly onClose: () => void
}) {
  const headingId = useId()
  const text = attachment.extractedText ?? ''
  const truncated = host.isTruncatedAttachmentText(text)
  const displayText = truncated ? host.stripAttachmentTruncatedMarker(text) : text
  const parsedJson = parseJsonAttachment(attachment, text, truncated)
  const [jsonMode, setJsonMode] = useState<StructuredJsonViewMode>(
    () => parsedJson?.summary.defaultMode ?? 'tree',
  )
  const [copied, setCopied] = useState(false)
  const subtitle = attachmentSubtitle(attachment)
  const { Button, ModalDialog, icons } = host
  const { Check, Copy, FileText, X } = icons

  useEffect(() => {
    if (!copied) return
    const timer = globalThis.setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
    return () => globalThis.clearTimeout(timer)
  }, [copied])

  function handleCopy() {
    host.copyText(text)
    setCopied(true)
  }

  return (
    <ModalDialog
      labelledBy={headingId}
      onClose={onClose}
      className="max-w-192 overflow-y-hidden p-0"
    >
      <div className="flex max-h-(--modal-max-height) min-h-0 flex-col bg-bg">
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <FileText className="size-4 shrink-0 text-text-tertiary" />
            <div className="min-w-0">
              <h2
                id={headingId}
                className="truncate text-sm font-medium leading-tight text-text-primary"
              >
                {attachment.name}
              </h2>
              {subtitle ? (
                <p className="truncate text-xs leading-tight text-text-tertiary">{subtitle}</p>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {parsedJson ? (
              <JsonViewModeSwitch mode={jsonMode} host={host} onChange={setJsonMode} />
            ) : null}
            {text ? (
              <Button
                variant="ghost"
                size="xs"
                aria-label={`Copy ${attachment.name}`}
                onClick={handleCopy}
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </Button>
            ) : null}
            <Button variant="ghost" size="icon-sm" aria-label="Close preview" onClick={onClose}>
              <X className="size-4" />
            </Button>
          </div>
        </header>

        {truncated ? (
          <div
            role="status"
            className="shrink-0 border-b border-border bg-bg-tertiary px-4 py-2 text-xs text-text-secondary"
          >
            Showing the first {host.maxExtractedTextChars.toLocaleString('en-US')} characters
            (truncated).
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-hidden">
          <AttachmentPreviewBody
            attachment={attachment}
            displayText={displayText}
            parsedJson={parsedJson}
            jsonMode={jsonMode}
            host={host}
          />
        </div>
      </div>
    </ModalDialog>
  )
}
