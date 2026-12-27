import type { SessionId } from '@shared/types/brand'
import { PictureInPicture2 } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { usePopOutSession } from '../hooks/usePopOutSession'

const POP_OUT_DETAIL = 'Moves this session into a small window above other apps.'
const NO_SESSION_DETAIL = 'Send a first message to pop out this session.'

/** The header's Pop out button. A new session draft has no Session to pop out (decision 21). */
export function PopOutSessionButton({ sessionId }: { readonly sessionId: SessionId | null }) {
  const popOut = usePopOutSession()
  return (
    <Button
      variant="ghost"
      size="none"
      radius="sm"
      data-qa="header-pop-out"
      aria-label="Pop out"
      title="Pop out"
      aria-description={sessionId === null ? NO_SESSION_DETAIL : POP_OUT_DETAIL}
      disabled={sessionId === null}
      onClick={() => {
        if (sessionId !== null) void popOut(sessionId)
      }}
      className="no-drag size-6 shrink-0 text-text-muted hover:text-text-primary disabled:opacity-35"
    >
      <PictureInPicture2 aria-hidden="true" className="size-3.5" />
    </Button>
  )
}
