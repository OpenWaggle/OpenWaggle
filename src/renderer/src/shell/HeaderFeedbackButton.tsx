import { Bug } from 'lucide-react'
import { Button } from '@/shared/ui/Button'

export function FeedbackButton({ onOpen }: { readonly onOpen: () => void }) {
  return (
    <Button
      variant="ghost"
      size="none"
      radius="sm"
      type="button"
      aria-label="Report a bug"
      // Must not forward the click event: onOpen is openFeedbackModal(errorContext?),
      // so passing the MouseEvent through made errorContext a truthy non-error
      // object and crashed the modal on `errorContext.userMessage.trim()`.
      onClick={() => onOpen()}
      className="no-drag size-7 text-text-muted hover:text-text-primary"
      title="Report a bug"
    >
      <Bug aria-hidden="true" className="size-3.5" />
    </Button>
  )
}
