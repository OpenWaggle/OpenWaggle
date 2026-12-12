import type { UIMessage } from '@shared/types/chat-ui'
import { Check, Copy, GitBranch, GitFork } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { MessageTimestamp } from './MessageTimestamp'

const ACTION_CLASS =
  'flex cursor-pointer items-center gap-1 text-xs text-text-muted hover:text-text-secondary'

interface UserMessageActionsProps {
  readonly message: UIMessage
  /** False for a steer the agent has not read yet: it takes no edit or fork and has no send time. */
  readonly sent: boolean
  readonly copied: boolean
  readonly onCopy: () => void
  readonly onBranchFromMessage?: (messageId: string) => void
  readonly onForkFromMessage?: (messageId: string) => void
}

/**
 * The row under a prompt: Edit, Fork, and Copy fade in on hover, and the time it was sent stays
 * visible at the outer edge, mirroring a reply's `TurnReplyActions`.
 */
export function UserMessageActions({
  message,
  sent,
  copied,
  onCopy,
  onBranchFromMessage,
  onForkFromMessage,
}: UserMessageActionsProps) {
  return (
    // Spaced for touch, 4px in to clear the sidebar resize rail.
    <div className="absolute -bottom-7 right-0 flex items-center gap-2 pointer-coarse:right-1 pointer-coarse:gap-7">
      {/* The actions fade in on hover, and always show on a device that cannot hover. */}
      <div className="flex items-center gap-2 opacity-0 transition-opacity focus-within:opacity-100 group-hover/user-msg:opacity-100 hover-none:opacity-100 pointer-coarse:gap-7">
        {onBranchFromMessage && sent ? (
          <Button
            variant="unstyled"
            type="button"
            title="Edit from here"
            aria-label="Edit from here"
            onClick={() => onBranchFromMessage(message.id)}
            className={ACTION_CLASS}
          >
            <GitBranch className="size-3" />
          </Button>
        ) : null}
        {onForkFromMessage && sent ? (
          <Button
            variant="unstyled"
            type="button"
            title="Fork from here"
            aria-label="Fork from here"
            onClick={() => onForkFromMessage(message.id)}
            className={ACTION_CLASS}
          >
            <GitFork className="size-3" />
          </Button>
        ) : null}
        <Button
          variant="unstyled"
          type="button"
          title="Copy message"
          aria-label="Copy message"
          onClick={onCopy}
          className={ACTION_CLASS}
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        </Button>
      </div>
      {/* A Scheduled task's prompt already shows its send time in the provenance line above. */}
      {sent && !message.metadata?.scheduledTask ? (
        <MessageTimestamp createdAt={message.createdAt} />
      ) : null}
    </div>
  )
}
