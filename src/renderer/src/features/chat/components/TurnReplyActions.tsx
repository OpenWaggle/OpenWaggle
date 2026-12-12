import type { UIMessage } from '@shared/types/chat-ui'
import { Check, ClipboardType, Copy, GitBranch, GitFork } from 'lucide-react'
import type { ReactNode } from 'react'
import { useCopyToClipboard } from '@/shared/hooks/useCopyToClipboard'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { TRANSCRIPT_SELECTION_HOST } from '../lib/transcript-selection-host'
import { loadTranscriptSelectionChunk } from './transcript-selection-chunk-loader'
import { useChatDisplayMarkdownFormatter } from './ChatDisplayPathContext'
import { MessageTimestamp } from './MessageTimestamp'

interface TurnReplyActionHandlers {
  readonly onBranchFromMessage?: (messageId: string) => void
  readonly onForkFromResponse?: (messageId: string) => void
}

interface TurnReplyActionsProps {
  readonly message: UIMessage
  readonly actions: TurnReplyActionHandlers
  /** The latest reply keeps its actions in view; earlier ones show them on hover. Its time always shows. */
  readonly latest: boolean
  /**
   * While the Session runs it takes no branch or copy, so only the copies stay; the bar keeps
   * its place, so sending does not move the reply above the new turn.
   */
  readonly running: boolean
}

/** The text a reply shows, as Copy copies it: its text parts, without tool calls or thinking. */
function replyText(message: UIMessage) {
  return message.parts
    .flatMap((part) => (part.type === 'text' && part.content.trim() ? [part.content] : []))
    .join('\n\n')
}

function ActionButton({
  label,
  onClick,
  children,
}: {
  readonly label: string
  readonly onClick: () => void
  readonly children: ReactNode
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="flex cursor-pointer items-center rounded p-0.5 text-text-muted transition-colors hover:text-text-secondary"
    >
      {children}
    </Button>
  )
}

/**
 * Copies a reply's Markdown as it shows. Its serializer loads with the selection toolbar's chunk on
 * first use, not with the chat surface every transcript waits for.
 */
async function copyReplyAsText(markdown: string, copy: (text: string, html: string) => void) {
  try {
    const { replyClipboardContent } = await loadTranscriptSelectionChunk()
    const shown = replyClipboardContent(markdown, TRANSCRIPT_SELECTION_HOST)
    copy(shown.text, shown.html)
  } catch {
    // The chunk can fail to load (an update swapped the hashed chunks).
    TRANSCRIPT_SELECTION_HOST.showToast('The response could not be copied.', 'error')
  }
}

/**
 * The actions of a settled turn's reply, at the end of the whole turn: after its folded work, its
 * text, and its changed-files card, which opens the turn's diff (ADR 0055). Continue, Fork, and
 * Copy mirror a user message's Edit, Fork, and Copy. Copy response copies the reply's Markdown;
 * Copy response as text copies it as it shows, formatted, for chat and document apps.
 */
export function TurnReplyActions({ message, actions, latest, running }: TurnReplyActionsProps) {
  const { copied, copy } = useCopyToClipboard()
  const textCopy = useCopyToClipboard()
  const formatDisplayMarkdown = useChatDisplayMarkdownFormatter()
  const text = replyText(message)
  const onBranchFromMessage = running ? undefined : actions.onBranchFromMessage
  const onForkFromResponse = running ? undefined : actions.onForkFromResponse
  return (
    <div
      data-turn-reply-actions={message.id}
      // Pulled up to the turn it closes, out of the transcript's row gap.
      className="-mt-4 flex items-center gap-2 pointer-coarse:mt-0 pointer-coarse:gap-6"
    >
      <MessageTimestamp createdAt={message.createdAt} />
      <div
        className={cn(
          'flex items-center gap-1.5 transition-opacity pointer-coarse:gap-6',
          // An earlier turn's actions show on hover or focus, and always on a device that cannot hover.
          !latest &&
            'opacity-0 group-hover/turn-reply:opacity-100 focus-within:opacity-100 hover-none:opacity-100',
        )}
      >
        {onBranchFromMessage ? (
          <ActionButton label="Continue from here" onClick={() => onBranchFromMessage(message.id)}>
            <GitBranch className="size-3.5" />
          </ActionButton>
        ) : null}
        {onForkFromResponse ? (
          <ActionButton
            label="Fork from this response"
            onClick={() => onForkFromResponse(message.id)}
          >
            <GitFork className="size-3.5" />
          </ActionButton>
        ) : null}
        {text ? (
          <>
            <ActionButton label="Copy response" onClick={() => copy(text)}>
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </ActionButton>
            <ActionButton
              label="Copy response as text"
              onClick={() => void copyReplyAsText(formatDisplayMarkdown(text), textCopy.copy)}
            >
              {textCopy.copied ? (
                <Check className="size-3.5" />
              ) : (
                <ClipboardType className="size-3.5" />
              )}
            </ActionButton>
          </>
        ) : null}
      </div>
    </div>
  )
}
