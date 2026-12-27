import type { UIMessage } from '@shared/types/chat-ui'
import { Check, Copy, GitBranch, GitFork, Layers, Waypoints } from 'lucide-react'
import { Children, cloneElement, isValidElement, type ReactNode, useEffect } from 'react'
import type { Components } from 'react-markdown'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import { remarkSessionLinks } from '@/features/chat/lib/remark-session-links'
import { SessionMessageImages, useSessionMessageImageResources } from '@/features/session-summary'
import { useCopyToClipboard } from '@/shared/hooks/useCopyToClipboard'
import { releaseMessageImagePreviewUrls } from '@/shared/lib/attachment-preview-urls'
import { cn } from '@/shared/lib/cn'
import { NonFetchingMarkdownImage } from '@/shared/lib/markdown-link-components'
import { safeMarkdownRehypePlugins, safeMarkdownUrlTransform } from '@/shared/lib/markdown-safety'
import { createSyntaxMarkdownComponents } from '@/shared/lib/syntax/markdown-components'
import { useChatDisplayTextFormatter } from './ChatDisplayPathContext'
import { renderTextWithMentions } from './MentionText'
import { OptimisticMessageImages } from './OptimisticMessageImages'
import { ScheduledMessageFrame } from './ScheduledMessageProvenance'
import { SteerDeliveryStatus } from './SteerDeliveryStatus'
import { MessageActionButton } from './MessageActionButton'
import { MessageTimestamp } from './MessageTimestamp'
import {
  isAttachmentText,
  isLegacyImageInputText,
  parseAttachmentName,
  UserMessageAttachmentChips,
  visibleAttachmentParts,
} from './UserMessageAttachments'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'

/**
 * People write prompts as typed text, not strict CommonMark: a single newline they type or paste
 * is meant as a line break. `remark-breaks` keeps those lines instead of folding them into one
 * paragraph, while Markdown (lists, headings, fences, tables) still renders.
 */
const USER_REMARK_PLUGINS = [remarkGfmParse, remarkBreaks, remarkSessionLinks]

/**
 * Recursively walks ReactNode children, replacing string nodes with
 * composer-reference-chip-enriched fragments. Skips recursion into <a> and
 * <code> elements to avoid chipifying link text or code content.
 *
 * Uses Children.map/cloneElement because ReactMarkdown children are opaque
 * ReactNode trees. If React deprecates these APIs, migrate
 * to a custom remark plugin instead.
 */
function processChildrenForComposerReferences(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === 'string') {
      const parts = renderTextWithMentions(child)
      return parts.length > 0 ? parts : child
    }

    if (isValidElement<{ children?: ReactNode }>(child) && child.props.children !== undefined) {
      // Don't recurse into links or code — @mentions there should stay plain
      if (typeof child.type === 'string' && (child.type === 'a' || child.type === 'code')) {
        return child
      }
      return cloneElement(child, {}, processChildrenForComposerReferences(child.props.children))
    }

    return child
  })
}

function UserMarkdownParagraph({ children }: { readonly children?: ReactNode }) {
  return <p>{processChildrenForComposerReferences(children)}</p>
}

function UserMarkdownListItem({ children }: { readonly children?: ReactNode }) {
  return <li>{processChildrenForComposerReferences(children)}</li>
}

const userMarkdownComponents: Components = createSyntaxMarkdownComponents({
  p: UserMarkdownParagraph,
  li: UserMarkdownListItem,
  img: NonFetchingMarkdownImage,
})

function WaggleInvocationChip({ message }: { readonly message: UIMessage }) {
  const invocation = message.metadata?.waggleInvocation
  if (!invocation) return null

  return (
    <span className="mt-px inline-flex shrink-0 items-center gap-1.5 rounded-md border border-accent/30 bg-accent-fill/10 px-2 py-1 text-xs text-accent">
      <Waypoints className="size-3.5" />
      <span>{invocation.presetName}</span>
      {invocation.source === 'agent' ? (
        <span className="text-xs uppercase tracking-wide text-accent/60">agent</span>
      ) : null}
    </span>
  )
}

function UserMessageContent({
  message,
  contentParts,
}: {
  readonly message: UIMessage
  readonly contentParts: readonly Extract<UIMessage['parts'][number], { type: 'text' }>[]
}) {
  const formatDisplayText = useChatDisplayTextFormatter()
  if (contentParts.length === 0) return null
  return (
    <div
      className={cn(
        'prose prose-user min-w-0 flex-1 max-w-none break-words [overflow-wrap:anywhere]',
        message.metadata?.steerDelivery !== undefined && 'text-text-secondary',
      )}
    >
      {contentParts.map((part) => (
        <ReactMarkdown
          key={`${message.id}-text-${part.content}`}
          remarkPlugins={USER_REMARK_PLUGINS}
          rehypePlugins={safeMarkdownRehypePlugins}
          urlTransform={safeMarkdownUrlTransform}
          components={userMarkdownComponents}
        >
          {formatDisplayText(part.content)}
        </ReactMarkdown>
      ))}
    </div>
  )
}

/**
 * An unsent steer has no send time yet; a Scheduled task's prompt and a Change request watch's
 * message show their own above them.
 */
function promptSendTime(message: UIMessage) {
  const metadata = message.metadata
  return metadata?.steerDelivery || metadata?.scheduledTask || metadata?.changeRequestWatch
    ? undefined
    : message.createdAt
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

export function UserMessageBubble({
  message,
  onBranchFromMessage,
  onForkFromMessage,
  onAskOtherModels,
  askOtherModelsWaits,
}: UserMessageBubbleProps) {
  const { copied, copy } = useCopyToClipboard()
  const messageNodeId = message.metadata?.sessionNodeId ?? message.id
  const capturedImages = useSessionMessageImageResources(messageNodeId)

  useEffect(() => {
    if (capturedImages.length > 0) releaseMessageImagePreviewUrls(message)
  }, [capturedImages.length, message])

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
  const askDisabledReason = askUnavailableReason(
    attachmentNames.length > 0 ||
      capturedImages.length > 0 ||
      optimisticImages.length > 0 ||
      textParts.some((part) => isLegacyImageInputText(part.content)),
    askOtherModelsWaits === true,
  )
  const steerDelivery = message.metadata?.steerDelivery
  const isSteerPreview = steerDelivery !== undefined

  function handleCopy() {
    copy(contentParts.map((p) => p.content).join('\n'))
  }

  return (
    <ScheduledMessageFrame message={message}>
      {/* Room under the bubble for its always-visible time and the actions beside it. */}
      <div className="group/user-msg flex justify-end w-full pb-8">
        <div
          className={cn(
            'relative min-w-0 max-w-full rounded-2xl rounded-br-xs border px-3.5 py-2.5',
            // A steer the agent has not read yet is not part of the conversation so far.
            isSteerPreview
              ? 'border-dashed border-border bg-transparent'
              : 'border-border-light bg-bg-hover',
          )}
          data-steer-delivery={steerDelivery}
          data-user-message-bubble
        >
          <SessionMessageImages messageId={messageNodeId} attachmentNames={attachmentNames} />
          {capturedImages.length === 0 ? <OptimisticMessageImages message={message} /> : null}
          <UserMessageAttachmentChips messageId={message.id} parts={attachmentParts} />
          {message.metadata?.waggleInvocation ? (
            <div className="flex min-w-0 items-start gap-2" data-waggle-invocation-line="true">
              <WaggleInvocationChip message={message} />
              <UserMessageContent message={message} contentParts={contentParts} />
            </div>
          ) : (
            <UserMessageContent message={message} contentParts={contentParts} />
          )}
          {steerDelivery ? <SteerDeliveryStatus delivery={steerDelivery} /> : null}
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
              <MessageActionButton label="Copy message" onClick={handleCopy}>
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              </MessageActionButton>
            </div>
            <MessageTimestamp createdAt={promptSendTime(message)} />
          </div>
        </div>
      </div>
    </ScheduledMessageFrame>
  )
}
