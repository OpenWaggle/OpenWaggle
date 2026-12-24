import { ChevronDown } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { CHAT_CONTENT_FRAME_CLASS } from '../lib/chat-content-layout'

interface ScrollToBottomButtonProps {
  readonly visible: boolean
  /** A run is still producing output below the fold. */
  readonly working?: boolean
  readonly onClick: () => void
}

export function ScrollToBottomButton({
  visible,
  working = false,
  onClick,
}: ScrollToBottomButtonProps) {
  /*
   * Hidden means gone for input too. The wrapper faded out but the button kept
   * `pointer-events-auto`, so an invisible control over the bottom of the transcript swallowed
   * clicks meant for the rows beneath it and stayed in the tab order.
   *
   * `inert` alone hides it: it removes the subtree from the accessibility tree and the tab order,
   * and moves focus out. `aria-hidden` on top of it warned in the console whenever the pill hid
   * while focused, which is exactly what clicking it does (#356).
   *
   * The wrapper is a conversation frame, so it centres the pill on the rows and the composer: a
   * docked Session Summary moves every frame clear of it (globals.css), and a pill centred on the
   * whole panel sat off the conversation's middle. Only opacity and translate animate, so the pill
   * moves with the frames instead of sliding after them.
   */
  return (
    <div
      inert={!visible}
      className={cn(
        CHAT_CONTENT_FRAME_CLASS,
        'pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center',
        'transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
      )}
    >
      <Button
        variant="unstyled"
        type="button"
        onClick={onClick}
        tabIndex={visible ? undefined : -1}
        className={cn(
          visible ? 'pointer-events-auto' : 'pointer-events-none',
          // One line: in a 330px chat at 125% the label wrapped to two lines over the transcript
          // (the layout check), and it still fits on one inside the frame of a 260px chat.
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-button-border px-2.5 py-1.5',
          'bg-bg-secondary text-xs text-text-secondary shadow-sm',
          'transition-colors hover:border-accent/40 hover:bg-bg-hover hover:text-text-primary',
          'active:border-accent/70 active:bg-[color-mix(in_oklab,var(--color-bg-secondary)_88%,var(--color-accent-fill)_12%)] active:text-text-primary',
          'focus-visible:outline-none',
        )}
        aria-label="Scroll to bottom"
        data-working={working ? 'true' : undefined}
      >
        {working ? (
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-accent animate-pulse motion-reduce:animate-none"
          />
        ) : null}
        <ChevronDown className="size-3" />
        <span>Scroll to bottom</span>
      </Button>
    </div>
  )
}
