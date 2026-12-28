import { ATTACHMENT } from '@shared/constants/resource-limits'
import {
  isTruncatedAttachmentText,
  stripAttachmentTruncatedMarker,
} from '@shared/utils/attachment-text'
import { Check, ChevronRight, Copy, FileText, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { NonFetchingMarkdownImage } from '@/shared/lib/markdown-link-components'
import { safeMarkdownRehypePlugins, safeMarkdownUrlTransform } from '@/shared/lib/markdown-safety'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import { languageFromPath } from '@/shared/lib/syntax/language-registry'
import { createSyntaxMarkdownComponents } from '@/shared/lib/syntax/markdown-components'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { PlainTextBlock } from '@/shared/ui/PlainTextBlock'
import { StructuredPayload } from '@/shared/ui/StructuredPayload'
import { SyntaxBlock } from '@/shared/ui/SyntaxBlock'
import type { UserMessagePreviewHost } from './user-message-preview-host-types'

const MARKDOWN_REMARK_PLUGINS = [remarkGfmParse]
const MARKDOWN_COMPONENTS = createSyntaxMarkdownComponents({
  img: NonFetchingMarkdownImage,
})

function renderAttachmentMarkdown(text: string) {
  return (
    <ReactMarkdown
      remarkPlugins={MARKDOWN_REMARK_PLUGINS}
      rehypePlugins={safeMarkdownRehypePlugins}
      urlTransform={safeMarkdownUrlTransform}
      components={MARKDOWN_COMPONENTS}
    >
      {text}
    </ReactMarkdown>
  )
}

/**
 * Shared chat-surface primitives handed to the lazy user-message preview chunk so Rolldown does
 * not split shared modules out of the chat surface into extra chat-ready chunks.
 */
export const USER_MESSAGE_PREVIEW_HOST: UserMessagePreviewHost = {
  Button,
  ModalDialog,
  PlainTextBlock,
  StructuredPayload,
  SyntaxBlock,
  renderMarkdown: renderAttachmentMarkdown,
  icons: { Check, ChevronRight, Copy, FileText, X },
  cn,
  copyText: (text) => api.copyToClipboard(text),
  languageFromPath,
  isTruncatedAttachmentText,
  stripAttachmentTruncatedMarker,
  maxExtractedTextChars: ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS,
}
