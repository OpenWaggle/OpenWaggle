import type { AgentLoopNotifyLevel } from '@shared/types/agent-loop-interaction'
import { CircleAlert, Info, TriangleAlert, X } from 'lucide-react'
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { NOTICE_DISMISS_ATTRIBUTE } from '../hooks/useFocusAfterDismiss'
import { useChatDisplayText } from './ChatDisplayPathContext'

const DISMISS_ICON_STROKE_WIDTH = 2.25

export interface VisibleNotification {
  readonly id: string
  readonly level: AgentLoopNotifyLevel
  readonly message: string
  readonly timestamp: number
}

function notificationTone(level: AgentLoopNotifyLevel) {
  if (level === 'error') return { icon: 'text-error', border: 'border-error/40 bg-error/12' }
  if (level === 'warning') {
    return { icon: 'text-warning', border: 'border-warning/30 bg-warning/10' }
  }
  return { icon: 'text-info', border: 'border-border/60 bg-bg-secondary/92' }
}

function NotificationIcon({
  level,
  className,
}: {
  readonly level: AgentLoopNotifyLevel
  readonly className: string
}) {
  if (level === 'error') return <CircleAlert className={className} />
  if (level === 'warning') return <TriangleAlert className={className} />
  return <Info className={className} />
}

function notificationLabel(level: AgentLoopNotifyLevel) {
  if (level === 'error') return 'Error notification'
  if (level === 'warning') return 'Warning notification'
  return 'Notification'
}

/** Whether `ref`'s text runs past its clamp, measured again as its box changes. */
function useRunsPastClamp(ref: RefObject<HTMLElement | null>, clamped: boolean) {
  const [runsPast, setRunsPast] = useState(false)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !clamped) return
    const measure = () => setRunsPast(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, clamped])
  return runsPast
}

/**
 * One agent notice in the corner stack (`AgentNotificationStack`). `compact`, in a narrow or short
 * chat, clamps its message to three lines with Show more, which shows the whole of it, rather than
 * a box that scrolls inside the stack.
 */
export function NotificationCard({
  notification,
  onDismiss,
  compact = false,
  footer = null,
}: {
  readonly notification: VisibleNotification
  readonly onDismiss: (id: string) => void
  readonly compact?: boolean
  /** Compact only: what ends the card's last row, the stack's "N more behind". */
  readonly footer?: ReactNode
}) {
  const tone = notificationTone(notification.level)
  const displayMessage = useChatDisplayText(notification.message)
  const messageRef = useRef<HTMLParagraphElement>(null)
  const [whole, setWhole] = useState(false)
  const clamped = compact && !whole
  const runsPast = useRunsPastClamp(messageRef, clamped)

  return (
    <div
      className={cn(
        'pointer-events-auto relative w-full select-none overflow-visible rounded-lg border px-3.5 text-sm text-text-primary shadow-xl shadow-bg/25 backdrop-blur-sm',
        compact ? 'py-2.5' : 'py-3',
        tone.border,
      )}
      data-notification-level={notification.level}
    >
      <div className="absolute -top-1.5 -right-1.5 z-20">
        <Button
          {...{ [NOTICE_DISMISS_ATTRIBUTE]: '' }}
          aria-label={`Dismiss ${notificationLabel(notification.level).toLowerCase()}`}
          className="size-6 rounded-full border border-border/60 bg-bg-secondary/92 backdrop-blur-sm"
          onClick={() => onDismiss(notification.id)}
          size="icon-xs"
          variant="ghost"
        >
          <X className="size-3" strokeWidth={DISMISS_ICON_STROKE_WIDTH} />
        </Button>
      </div>

      <div className="flex min-w-0 gap-2">
        <NotificationIcon
          level={notification.level}
          className={cn('mt-0.5 size-4 shrink-0', tone.icon)}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 pr-4">
          {/* Compact, one line: wrapped to two at 125% in the main window at 800 x 600, it left the
              message's first line 24px of its 25px in the transcript's 4.5rem
              (the layout check). */}
          <p
            className={cn(
              'text-xs font-medium text-text-muted uppercase',
              compact ? 'truncate tracking-wider' : 'tracking-widest',
            )}
          >
            {notificationLabel(notification.level)}
          </p>
          {/* A long message scrolls inside the card (`[data-notification-message]` in globals.css),
              so the notice leaves the composer clear; compact, it is clamped or whole instead. */}
          <p
            className={cn(
              'min-w-0 text-xs leading-5 text-text-secondary wrap-anywhere',
              // Compact, its height is the clamp's, not the cap a short chat sets on a message,
              // which cut the third line at 125%.
              compact ? 'max-h-none' : 'overflow-y-auto',
              clamped ? 'line-clamp-3' : null,
            )}
            data-notification-message=""
            ref={messageRef}
          >
            {displayMessage}
          </p>
          {/* One row for Show more and "N more behind": the card stays inside the smallest
              transcript, and with touch their hit areas sit side by side, not one over the other. */}
          {compact && (whole || runsPast || footer) ? (
            <div className="flex items-center justify-between gap-2">
              {whole || runsPast ? (
                <Button
                  aria-expanded={whole}
                  className="h-auto px-0 py-0.5 text-xs text-text-muted hover:text-text-secondary"
                  onClick={() => setWhole((current) => !current)}
                  size="none"
                  variant="unstyled"
                >
                  {whole ? 'Show less' : 'Show more'}
                </Button>
              ) : (
                <span />
              )}
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
