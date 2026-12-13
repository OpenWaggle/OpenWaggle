import type { SessionId } from '@shared/types/brand'
import { PictureInPicture2 } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { usePopOutSession } from '../hooks/usePopOutSession'

const POP_OUT_TITLE = 'Pop out: move this session into a small window above other apps'
const NO_SESSION_TITLE = 'Send a first message to pop out this session'

/** The header's Pop out button. A new session draft has no Session to pop out (decision 21). */
export function PopOutSessionButton({ sessionId }: { readonly sessionId: SessionId | null }) {
  const popOut = usePopOutSession()
  return (
    <Button
      variant="secondary"
      size="none"
      radius="sm"
      data-qa="header-pop-out"
      aria-label="Pop out"
      title={sessionId === null ? NO_SESSION_TITLE : POP_OUT_TITLE}
      disabled={sessionId === null}
      onClick={() => {
        if (sessionId !== null) void popOut(sessionId)
      }}
      className="no-drag h-7 border-button-border px-1.5 disabled:opacity-40"
    >
      <PictureInPicture2 aria-hidden="true" className="size-3.5 text-text-secondary" />
    </Button>
  )
}
