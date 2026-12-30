import type { UIMessage } from '@shared/types/chat-ui'
import { Check, Copy, GitBranch, GitFork, Layers } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SessionMessageImages, useSessionMessageImageResources } from '@/features/session-summary'
import { useCopyToClipboard } from '@/shared/hooks/useCopyToClipboard'
import { releaseMessageImagePreviewUrls } from '@/shared/lib/attachment-preview-urls'
import { cn } from '@/shared/lib/cn'
import {
  isUserMessageExpanded,
  setUserMessageExpanded,
  shouldCollapseUserMessage,
  userMessageCollapsedPreview,
} from '../lib/user-message-collapse'
import { useChatDisplayTextFormatter } from './ChatDisplayPathContext'
import { CollapsibleUserMessageBody, InlineUserMessageBody } from './CollapsibleUserMessageBody'
import { MessageActionButton } from './MessageActionButton'
import { MessageTimestamp } from './MessageTimestamp'
import { OptimisticMessageImages } from './OptimisticMessageImages'
import { SteerDeliveryStatus } from './SteerDeliveryStatus'
import {
  isAttachmentText,
  isLegacyImageInputText,
  parseAttachmentName,
  UserMessageAttachmentChips,
  visibleAttachmentParts,
} from './UserMessageAttachments'
import { resolveUserMessageOrigin } from './UserMessageOriginChip'

/** An unsent steer has no send time yet. */
function promptSendTime(message: UIMessage) {
  return message.metadata?.steerDelivery ? undefined : message.createdAt
}

const ASK_WAITS_FOR_THE_RUN = 'Wait for the current run to finish'
/** The Host's own words for refusing a message that carries files (`message-not-resendable`). */
const ASK_CARRIES_FILES = 'That message carries files, which another model cannot be sent yet.'

/**
 * Why Ask other models cannot be used on a message now, or undefined. The Host refuses a message
 * that carries files for good, so that reason comes before the wait for a Run.
 */
function askUnavailableReason(carriesFiles: boolean, runInProgress: boolean) {
  if (carriesFiles) return ASK_CARRIES_FILES
  return runInProgress ? ASK_WAITS_FOR_THE_RUN : undefined
}

function extractUserMessageParts(
  message: UIMessage,
  capturedImages: readonly { readonly title: string; readonly attachmentIndex: number | null }[],
) {
  const textParts = message.parts.filter(
    (p): p is Extract<(typeof message.parts)[number], { type: 'text' }> => p.type === 'text',
  )
  const contentParts = textParts.filter(
    (part) => !isAttachmentText(part.content) && !isLegacyImageInputText(part.content),
  )
  const attachmentNames = textParts
    .filter((part) => isAttachmentText(part.content))
    .map((part) => parseAttachmentName(part.content))
  const optimisticImages = message.parts.flatMap((part) =>
    part.type === 'image'
      ? [{ title: part.name ?? '', attachmentIndex: part.attachmentIndex ?? null }]
      : [],
  )
  const attachmentParts = visibleAttachmentParts(textParts, [
    ...capturedImages,
    ...optimisticImages,
  ])
  const carriesFiles =
    attachmentNames.length > 0 ||
    capturedImages.length > 0 ||
    optimisticImages.length > 0 ||
    textParts.some((part) => isLegacyImageInputText(part.content))
  return {
    contentParts,
    attachmentNames,
    attachmentParts,
    hasAttachments:
      attachmentParts.length > 0 || capturedImages.length > 0 || optimisticImages.length > 0,
    carriesFiles,
    rawText: contentParts.map((part) => part.content).join('\n'),
  }
}

/** Edit, Fork and Ask other models: each shows only where its handler is given. */
function UserMessageEditActions({
  messageId,
  onBranch,
  onFork,
  onAsk,
  askDisabledReason,
}: {
  readonly messageId: string
  readonly onBranch: ((messageId: string) => void) | undefined
  readonly onFork: ((messageId: string) => void) | undefined
  readonly onAsk: ((messageId: string) => void) | undefined
  /** Why Ask other models cannot be used on this message now; it shows disabled with this tip. */
  readonly askDisabledReason: string | undefined
}) {
  return (
    <>
      {onBranch ? (
        <MessageActionButton
          label="Edit from here"
          detail="Goes back to just before this message and puts its text in the message box."
          onClick={() => onBranch(messageId)}
        >
          <GitBranch className="size-3" />
        </MessageActionButton>
      ) : null}
      {onFork ? (
        <MessageActionButton
          label="Fork from here"
          detail="Starts a new session from just before this message, with its text ready to edit."
          onClick={() => onFork(messageId)}
        >
          <GitFork className="size-3" />
        </MessageActionButton>
      ) : null}
      {onAsk ? (
        <MessageActionButton
          label="Ask other models"
          detail="Sends this message to other models, so you can compare their answers."
          onClick={() => onAsk(messageId)}
          {...(askDisabledReason === undefined ? {} : { disabledReason: askDisabledReason })}
        >
          <Layers className="size-3" />
        </MessageActionButton>
      ) : null}
    </>
  )
}

interface UserMessageBubbleProps {
  message: UIMessage
  onBranchFromMessage?: (messageId: string) => void
  onForkFromMessage?: (messageId: string) => void
  /** Offered by a root Session; it stays, disabled, while a Run is in progress. */
  onAskOtherModels?: (messageId: string) => void
  /** A Run is in progress, so Ask other models shows disabled until it ends. */
  askOtherModelsWaits?: boolean
}

function userBubbleClassName(collapsible: boolean, expanded: boolean, isSteerPreview: boolean) {
  return cn(
    'relative min-w-0 max-w-full rounded-2xl rounded-br-xs border',
    !collapsible && 'px-3.5 py-2.5',
    collapsible && expanded && 'w-full',
    // A steer the agent has not read yet is not part of the conversation so far.
    isSteerPreview
      ? 'border-dashed border-border bg-transparent'
      : 'border-border-light bg-bg-hover',
  )
}

export function UserMessageBubble({
  message,
  onBranchFromMessage,
  onForkFromMessage,
  onAskOtherModels,
  askOtherModelsWaits,
}: UserMessageBubbleProps) {
  const { copied, copy } = useCopyToClipboard()
  const formatDisplayText = useChatDisplayTextFormatter()
  const messageNodeId = message.metadata?.sessionNodeId ?? message.id
  const [expanded, setExpanded] = useState(() => isUserMessageExpanded(messageNodeId))
  const capturedImages = useSessionMessageImageResources(messageNodeId)

  useEffect(() => {
    if (capturedImages.length > 0) releaseMessageImagePreviewUrls(message)
  }, [capturedImages.length, message])

  const parsed = extractUserMessageParts(message, capturedImages)
  const askDisabledReason = askUnavailableReason(parsed.carriesFiles, askOtherModelsWaits === true)
  const steerDelivery = message.metadata?.steerDelivery
  const isSteerPreview = steerDelivery !== undefined
  const origin = resolveUserMessageOrigin(message)
  const collapsible = !isSteerPreview && shouldCollapseUserMessage(parsed.rawText)
  const previewText = collapsible
    ? userMessageCollapsedPreview(formatDisplayText(parsed.rawText))
    : ''

  const attachmentsSlot = (
    <>
      <SessionMessageImages messageId={messageNodeId} attachmentNames={parsed.attachmentNames} />
      {capturedImages.length === 0 ? <OptimisticMessageImages message={message} /> : null}
      <UserMessageAttachmentChips messageId={message.id} parts={parsed.attachmentParts} />
    </>
  )

  return (
    /* Room under the bubble for its always-visible time and the actions beside it. */
    <div className="group/user-msg flex w-full justify-end pb-8">
      <div
        className={userBubbleClassName(collapsible, expanded, isSteerPreview)}
        data-steer-delivery={steerDelivery}
        data-user-message-bubble
        data-user-message-collapsed={collapsible ? String(!expanded) : undefined}
      >
        {collapsible ? (
          <CollapsibleUserMessageBody
            message={message}
            contentParts={parsed.contentParts}
            origin={origin}
            previewText={previewText}
            hasAttachments={parsed.hasAttachments}
            expanded={expanded}
            onToggleExpanded={() => {
              setExpanded((previous) => {
                const next = !previous
                setUserMessageExpanded(messageNodeId, next)
                return next
              })
            }}
          >
            {attachmentsSlot}
          </CollapsibleUserMessageBody>
        ) : (
          <>
            {attachmentsSlot}
            <InlineUserMessageBody
              message={message}
              contentParts={parsed.contentParts}
              origin={origin}
            />
            {steerDelivery ? <SteerDeliveryStatus delivery={steerDelivery} /> : null}
          </>
        )}
        {/* Spaced for touch, 4px in to clear the sidebar resize rail. The time stays at the
            outer edge; the actions fade in on hover, and always show on a device that cannot
            hover. Their 2px padding makes gap-1 and gap-6 the 8px and 28px between icons. */}
        <div className="absolute -bottom-7 right-0 flex items-center gap-2 pointer-coarse:right-1 pointer-coarse:gap-7">
          <div className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/user-msg:opacity-100 hover-none:opacity-100 pointer-coarse:gap-6">
            {isSteerPreview ? null : (
              <UserMessageEditActions
                messageId={message.id}
                onBranch={onBranchFromMessage}
                onFork={onForkFromMessage}
                onAsk={onAskOtherModels}
                askDisabledReason={askDisabledReason}
              />
            )}
            <MessageActionButton label="Copy message" onClick={() => copy(parsed.rawText)}>
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            </MessageActionButton>
          </div>
          <MessageTimestamp createdAt={promptSendTime(message)} />
        </div>
      </div>
    </div>
  )
}
