import type {
  AgentLoopNotifyInteraction,
  AgentLoopNotifyLevel,
} from '@shared/types/agent-loop-interaction'
import type { AgentTransportInteractionRequestEvent } from '@shared/types/stream'
import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react'
import { useFocusAfterDismiss } from '../hooks/useFocusAfterDismiss'
import { useShownNotices } from '../hooks/useShownNotices'
import { notificationLifetimeMs, orderNotifications } from '../lib/notification-stack-model'
import type { AgentInteractionEvent } from '../lib/types-chat-row'
import { NotificationCard, type VisibleNotification } from './AgentNotificationCard'
import { MoreNoticesRow, NextNoticeButton } from './AgentNotificationStackButtons'
import { useChatDisplayText } from './ChatDisplayPathContext'
import { PoliteAnnouncer } from './PoliteAnnouncer'

const PEEK_STEP_PX = 12
const SCALE_STEP = 0.1

/**
 * A notice behind the front one peeks out below it, smaller. Its scale is given to its buttons'
 * touch areas too (`--hit-area-scale`, `globals.css`), so they stay 40px on screen: at 0.9 the
 * second notice's Dismiss had 36px (the layout check).
 */
function peekStyle(index: number) {
  const scale = String(1 - index * SCALE_STEP)
  const style: CSSProperties & { readonly '--hit-area-scale': string } = {
    transform: `translateY(${String(index * PEEK_STEP_PX)}px) scale(${scale})`,
    marginTop: `-${String(index * PEEK_STEP_PX)}px`,
    '--hit-area-scale': scale,
  }
  return style
}

type NotifyRequestEvent = AgentTransportInteractionRequestEvent & {
  readonly interaction: AgentLoopNotifyInteraction
}

function isNotifyRequest(event: AgentInteractionEvent): event is NotifyRequestEvent {
  return event.type === 'agent_interaction_request' && event.interaction.kind === 'notify'
}

function toVisibleNotifications(
  events: readonly AgentInteractionEvent[],
  dismissedIds: ReadonlySet<string>,
) {
  const byId = new Map<string, VisibleNotification>()

  for (const event of events) {
    if (!isNotifyRequest(event)) continue

    const id = event.interaction.interactionId
    if (dismissedIds.has(id)) continue

    byId.set(id, {
      id,
      level: event.interaction.level,
      message: event.interaction.message,
      timestamp: event.timestamp,
    })
  }

  return orderNotifications([...byId.values()])
}

/**
 * Runs one notice's dismissal clock, counting only focused time.
 *
 * Mounted per notice id and rendering nothing, which is how T3 Code does it
 * (`ui/toast.tsx:455`). Two reasons it matters. Keying the timer to the notice rather than to the
 * array means a newly arriving notice cannot restart everyone else's clock, which previously kept
 * informational notices on screen indefinitely during a busy run. Pausing on blur means a notice
 * cannot expire while the user is looking at another window, so nothing is missed silently.
 *
 * Mounted for every notice including ones queued behind the visible slots, so a hidden notice ages
 * out instead of appearing later once the visible ones go.
 *
 * `paused` covers pointer hover: hovering is the strongest available signal that a notice is being
 * read, and letting one expire under the pointer as the user reaches for Dismiss contradicts the
 * rule that a notice cannot expire unwatched. There is no history to recover it from.
 */
function NotificationDismissClock({
  id,
  level,
  paused,
  onExpire,
}: {
  readonly id: string
  readonly level: AgentLoopNotifyLevel
  readonly paused: boolean
  readonly onExpire: (id: string) => void
}) {
  useEffect(() => {
    const lifetime = notificationLifetimeMs(level)
    if (lifetime === null) return

    let remaining = lifetime
    let startedAt: number | null = null
    let timer: number | null = null

    const clear = () => {
      if (timer === null) return
      window.clearTimeout(timer)
      timer = null
    }

    const pause = () => {
      if (startedAt === null) return
      remaining = Math.max(0, remaining - (Date.now() - startedAt))
      startedAt = null
      clear()
    }

    const start = () => {
      if (startedAt !== null) return
      startedAt = Date.now()
      clear()
      timer = window.setTimeout(() => {
        startedAt = null
        onExpire(id)
      }, remaining)
    }

    const sync = () => {
      if (!paused && document.visibilityState === 'visible' && document.hasFocus()) {
        start()
        return
      }
      pause()
    }

    sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    window.addEventListener('blur', sync)

    return () => {
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
      window.removeEventListener('blur', sync)
      pause()
      clear()
    }
  }, [id, level, paused, onExpire])

  return null
}

/**
 * The corner notification stack.
 *
 * Floats clear of the composer on purpose. The composer area is reserved for requests that hold the
 * run, so anything docked there is something the user must answer; a notice can never be answered,
 * so it belongs somewhere else. Follows T3 Code's placement (`ui/toast.tsx:562`), including the
 * offset below the header so it does not land on the window chrome.
 *
 * Remounted per session by its key at the mount site, so the local set cannot grow across the
 * workspace lifetime. The dismissal callback also removes the event from workspace-lifetime state,
 * so switching away and back cannot resurrect a notice already gone. T3 Code achieves the same by
 * filtering toasts to the active thread.
 */
export function AgentNotificationStack({
  events,
  onDismiss,
}: {
  readonly events: readonly AgentInteractionEvent[]
  readonly onDismiss?: (id: string) => void
}) {
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [expanded, setExpanded] = useState(false)
  const [hovering, setHovering] = useState(false)

  const notifications = useMemo(
    () => toVisibleNotifications(events, dismissedIds),
    [events, dismissedIds],
  )

  const dismiss = useCallback(
    (id: string) => {
      setDismissedIds((current) => new Set(current).add(id))
      onDismiss?.(id)
    },
    [onDismiss],
  )

  const { small, opened, visible, overflowCount, showNext, nextButtonRef, holdFront } =
    useShownNotices(notifications, expanded)
  // A Dismiss from the keyboard hands focus on.
  const stackRef = useFocusAfterDismiss(notifications)
  // In a small chat it ends the card's last row, beside Show more.
  const nextNotice = (
    <NextNoticeButton
      buttonRef={nextButtonRef}
      count={overflowCount}
      onClick={(event) => showNext(event.currentTarget)}
    />
  )
  const latestDisplayMessage = useChatDisplayText(notifications[0]?.message ?? '')

  return (
    <>
      {/* Every notice owns a clock, including ones behind the visible slots, so a hidden notice
          ages out rather than surfacing later. */}
      {notifications.map((notification) => (
        <NotificationDismissClock
          id={notification.id}
          key={notification.id}
          level={notification.level}
          onExpire={dismiss}
          paused={hovering}
        />
      ))}

      {/* Always mounted, so the newest notice is actually announced. A live region added in the same
          commit as its text is not announced. */}
      <PoliteAnnouncer
        message={latestDisplayMessage || null}
        label="Agent notification announcements"
      />

      {notifications.length === 0 ? null : (
        <output
          ref={stackRef}
          aria-label="Agent notifications"
          // Its place, width and scrolling are in `globals.css` (`[data-notification-stack]`).
          className="pointer-events-none absolute z-40 ml-auto flex flex-col gap-3"
          data-notification-stack=""
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setHovering(false)
            holdFront.onBlur(event)
          }}
          onFocus={(event) => {
            setHovering(true)
            holdFront.onFocus(event)
          }}
          // A mouse opens the stack by hovering. A touch's pointer enters too, just before its tap,
          // so only a mouse expands it: a tap on "N more behind" would otherwise close it again.
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse') setExpanded(true)
            setHovering(true)
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === 'mouse') setExpanded(false)
            setHovering(false)
          }}
          onPointerDown={holdFront.onPointerDown}
        >
          {visible.map((notification, index) => (
            <div
              className="origin-top transition-transform duration-200"
              key={notification.id}
              style={opened || index === 0 ? undefined : peekStyle(index)}
            >
              <NotificationCard
                compact={small}
                footer={small && overflowCount > 0 ? nextNotice : null}
                notification={notification}
                onDismiss={dismiss}
              />
            </div>
          ))}
          {overflowCount > 0 && !small ? (
            <MoreNoticesRow
              count={overflowCount}
              expanded={expanded}
              onToggle={() => setExpanded((current) => !current)}
            />
          ) : null}
        </output>
      )}
    </>
  )
}
