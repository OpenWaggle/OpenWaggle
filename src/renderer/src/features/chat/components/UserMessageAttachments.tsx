import type { ChatAttachmentPreview, UIMessage } from '@shared/types/chat-ui'
import { isVideoFileName } from '@shared/utils/attachment-limits'
import { FileDown, FileText, Image, Video } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { ATTACHMENT_TEXT_PREFIX } from '@/features/chat/lib/useAgentChat.utils'
import { USER_MESSAGE_PREVIEW_HOST } from '@/features/chat/lib/user-message-preview-host'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { loadUserMessagePreviewChunk } from './user-message-preview-chunk-loader'

const LazyAttachmentPreviewModal = lazy(() =>
  loadUserMessagePreviewChunk().then((module) => ({ default: module.AttachmentPreviewModal })),
)

// The files a user message carries, as text parts the bubble shows as chips rather than prose.

export function isAttachmentText(content: string) {
  return content.startsWith(ATTACHMENT_TEXT_PREFIX)
}

export function isLegacyImageInputText(content: string) {
  return /^\[Image input: [^\]]+\]$/u.test(content.trim())
}

export function parseAttachmentName(content: string) {
  const afterPrefix = content.slice(ATTACHMENT_TEXT_PREFIX.length)
  // Name is the first line after the prefix
  const newlineIndex = afterPrefix.indexOf('\n')
  return newlineIndex >= 0 ? afterPrefix.slice(0, newlineIndex) : afterPrefix
}

function getAttachmentIcon(name: string) {
  const lower = name.toLowerCase()
  if (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.gif') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.svg')
  ) {
    return Image
  }
  if (lower.endsWith('.pdf')) {
    return FileDown
  }
  if (isVideoFileName(name)) {
    return Video
  }
  return FileText
}

function AttachmentIcon({ name }: { readonly name: string }) {
  const icon = getAttachmentIcon(name)
  if (icon === Image) {
    return <Image className="size-3.5 shrink-0 text-text-tertiary" />
  }
  if (icon === FileDown) {
    return <FileDown className="size-3.5 shrink-0 text-text-tertiary" />
  }
  if (icon === Video) {
    return <Video className="size-3.5 shrink-0 text-text-tertiary" />
  }
  return <FileText className="size-3.5 shrink-0 text-text-tertiary" />
}

function AttachmentChip({
  name,
  onPreview,
}: {
  readonly name: string
  readonly onPreview?: () => void
}) {
  const chipClass = cn(
    'inline-flex items-center gap-1.5 rounded-md border border-border',
    'bg-bg-tertiary px-2 py-1 text-xs text-text-secondary',
  )
  if (onPreview) {
    return (
      <Button
        variant="unstyled"
        aria-label={`Preview ${name}`}
        onClick={onPreview}
        className={cn(
          chipClass,
          'cursor-pointer transition-colors hover:border-border-light hover:bg-bg-hover hover:text-text-primary',
        )}
      >
        <AttachmentIcon name={name} />
        <span className="max-w-50 truncate">{name}</span>
      </Button>
    )
  }
  return (
    <div className={chipClass}>
      <AttachmentIcon name={name} />
      <span className="max-w-50 truncate">{name}</span>
    </div>
  )
}

export function visibleAttachmentParts(
  textParts: readonly Extract<UIMessage['parts'][number], { type: 'text' }>[],
  capturedImages: readonly { readonly title: string; readonly attachmentIndex: number | null }[],
) {
  const attachmentParts = textParts.filter((part) => isAttachmentText(part.content))
  const capturedImageSlots = new Set(
    capturedImages.flatMap(({ attachmentIndex }) =>
      typeof attachmentIndex === 'number' ? [attachmentIndex] : [],
    ),
  )
  const capturedImageCountByName = new Map<string, number>()
  for (const image of capturedImages) {
    if (typeof image.attachmentIndex === 'number') continue
    capturedImageCountByName.set(image.title, (capturedImageCountByName.get(image.title) ?? 0) + 1)
  }

  return attachmentParts.filter((part, index) => {
    if (capturedImageSlots.has(index)) return false
    const name = parseAttachmentName(part.content)
    const capturedCount = capturedImageCountByName.get(name) ?? 0
    if (capturedCount === 0) return true
    capturedImageCountByName.set(name, capturedCount - 1)
    return false
  })
}

/** One chip per attached file that no image already shows. */
export function UserMessageAttachmentChips({
  messageId,
  parts,
}: {
  readonly messageId: string
  readonly parts: readonly Extract<UIMessage['parts'][number], { type: 'text' }>[]
}) {
  const [previewAttachment, setPreviewAttachment] = useState<ChatAttachmentPreview | null>(null)

  if (parts.length === 0) return null
  // A message can attach the same file twice: each chip's key counts the copies before it.
  const copies = new Map<string, number>()
  const chips = parts.map((part) => {
    const copy = (copies.get(part.content) ?? 0) + 1
    copies.set(part.content, copy)
    const name = part.attachment?.name ?? parseAttachmentName(part.content)
    const previewable = part.attachment?.extractedText?.trim() ? part.attachment : undefined
    return {
      key: `${messageId}-attachment-${part.content}-${String(copy)}`,
      name,
      previewable,
    }
  })
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-1.5 first:mt-0">
        {chips.map((chip) => (
          <AttachmentChip
            key={chip.key}
            name={chip.name}
            {...(chip.previewable
              ? { onPreview: () => setPreviewAttachment(chip.previewable ?? null) }
              : {})}
          />
        ))}
      </div>
      {previewAttachment ? (
        <Suspense fallback={null}>
          <LazyAttachmentPreviewModal
            attachment={previewAttachment}
            host={USER_MESSAGE_PREVIEW_HOST}
            onClose={() => setPreviewAttachment(null)}
          />
        </Suspense>
      ) : null}
    </>
  )
}
