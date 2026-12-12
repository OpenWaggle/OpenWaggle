import { ChevronDown } from 'lucide-react'
import { REQUEST_DETAILS_ATTRIBUTE } from '@/shared/lib/dock-room'
import { Button } from '@/shared/ui/Button'
import { PlainTextBlock } from '@/shared/ui/PlainTextBlock'
import { useChatDisplayText } from './ChatDisplayPathContext'

/** Details, opened or not as the card holds it: it moves when the card pins (`AgentAuthorizationRibbon`). */
export function RibbonDetails({
  message,
  open,
  onToggle,
}: {
  readonly message: string
  readonly open: boolean
  readonly onToggle: () => void
}) {
  const displayMessage = useChatDisplayText(message)

  return (
    <>
      <Button
        aria-expanded={open}
        // At its start in a small chat's column, where a flex item would span the card.
        className="mt-2 gap-1 self-start text-xs text-text-muted pointer-coarse:mt-4"
        {...{ [REQUEST_DETAILS_ATTRIBUTE]: '' }}
        onClick={onToggle}
        size="xs"
        variant="ghost"
      >
        <ChevronDown className={`size-3 ${open ? '' : '-rotate-90'}`} />
        Details
      </Button>
      {open ? (
        <div className="mt-2 max-w-full min-w-0 rounded-lg border border-border/65 bg-bg/70 p-3">
          {/* The payload lives here, never in the label. Pre-wrapped because every consent body is
              built as several lines, and capped so a large one scrolls instead of pushing the
              composer off screen. */}
          <PlainTextBlock reason="prose" className="max-h-40 max-w-full min-w-0 bg-transparent p-0">
            {displayMessage}
          </PlainTextBlock>
        </div>
      ) : null}
    </>
  )
}
