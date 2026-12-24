import type { SessionId } from '@shared/types/brand'
import { Eye, LoaderCircle, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import { useLinkedChangeRequestActions } from '@/queries/linked-change-requests'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { watchToggleText } from '../model/linked-change-request-presentation'

/** What the Host answered when it did not start or stop the watch, or null when it did. */
function refusalOf(result: { readonly status: string; readonly message?: string }) {
  if (result.status === 'refused' || result.status === 'failed') {
    return result.message ?? 'The watch did not change.'
  }
  return null
}

/**
 * The eye on a Linked change request (CONTEXT.md, Change request watch): a click starts a watch
 * until checks finish, or stops the one running. The Host's refusal (a merged request, a host
 * with no driver, an older Host) shows beside the eye until a click elsewhere or Escape.
 */
export function ChangeRequestWatchToggle({
  request,
  sessionId,
}: {
  readonly request: LinkedChangeRequestView
  readonly sessionId: SessionId
}) {
  const actions = useLinkedChangeRequestActions(sessionId)
  const [pending, setPending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const busy = useRef(false)
  /** The latest toggle; an older answer never replaces what a newer one showed. */
  const attempt = useRef(0)
  const eye = useRef<HTMLButtonElement>(null)
  const text = watchToggleText(request)
  const watched = request.watched

  async function toggle() {
    if (busy.current) return
    busy.current = true
    attempt.current += 1
    const thisAttempt = attempt.current
    setPending(true)
    setRefusal(null)
    const target = { url: request.url }
    try {
      const result = watched
        ? await actions.stopWatch(target)
        : await actions.startWatch(target, 'checks')
      if (attempt.current === thisAttempt) setRefusal(refusalOf(result))
    } finally {
      busy.current = false
      if (attempt.current === thisAttempt) setPending(false)
    }
  }

  return (
    <span className="relative inline-flex shrink-0">
      <Popover
        escapeClipping
        open={refusal !== null}
        onOpenChange={(open) => {
          if (!open) setRefusal(null)
        }}
        placement="bottom-end"
        className="w-60 p-2"
        trigger={
          <Button
            ref={eye}
            variant="ghost"
            size="icon-sm"
            aria-label={text.label}
            title={pending ? undefined : text.title}
            aria-busy={pending ? true : undefined}
            aria-disabled={pending ? true : undefined}
            className={cn(
              'aria-disabled:cursor-progress',
              watched && 'bg-accent-fill/10 text-accent hover:bg-accent-fill/20 hover:text-accent',
            )}
            onClick={() => void toggle()}
          >
            {pending ? (
              <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
            ) : (
              <Eye aria-hidden="true" className="size-3.5" />
            )}
          </Button>
        }
      >
        <div className="flex items-start gap-2 text-xs text-text-secondary">
          <p className="min-w-0 flex-1 break-words">{refusal}</p>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss"
            onClick={() => {
              setRefusal(null)
              eye.current?.focus()
            }}
          >
            <X aria-hidden="true" className="size-3" />
          </Button>
        </div>
      </Popover>
      {/* Mounted before the refusal arrives, so a screen reader announces it. */}
      <span role="status" className="sr-only">
        {refusal ?? ''}
      </span>
    </span>
  )
}
