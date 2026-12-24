import { ArrowDownToLine, Ban } from 'lucide-react'
import { cn } from '@/shared/lib/cn'

interface ComposerDropOverlayProps {
  readonly isAtCapacity: boolean
  readonly variant?: 'composer' | 'chat'
}

export function ComposerDropOverlay({
  isAtCapacity,
  variant = 'composer',
}: ComposerDropOverlayProps) {
  return (
    <div
      data-qa={variant === 'chat' ? 'chat-file-drop-overlay' : 'composer-file-drop-overlay'}
      className={cn(
        'pointer-events-none absolute flex items-center justify-center backdrop-blur-[1px]',
        variant === 'chat'
          ? 'inset-3 z-30 rounded-xl border-2 border-dashed'
          : 'inset-0 z-10 rounded-xl',
        isAtCapacity
          ? variant === 'chat'
            ? 'border-error/50 bg-error/5'
            : 'bg-error/5'
          : variant === 'chat'
            ? 'border-accent/50 bg-accent-fill/8'
            : 'bg-accent-fill/8',
      )}
    >
      <div
        className={cn(
          'flex items-center gap-2 rounded-lg bg-bg-secondary/90 px-4 py-2 shadow-sm border',
          isAtCapacity ? 'border-error/30' : 'border-accent/30',
        )}
      >
        {isAtCapacity ? <ComposerDropCapacityMessage /> : <ComposerDropReadyMessage />}
      </div>
    </div>
  )
}

function ComposerDropCapacityMessage() {
  return (
    <>
      <Ban className="size-4 text-error" />
      <span className="text-sm font-medium text-error-text">Maximum files attached</span>
    </>
  )
}

function ComposerDropReadyMessage() {
  return (
    <>
      <ArrowDownToLine className="size-4 text-accent" />
      <span className="text-sm font-medium text-accent">Drop files to attach</span>
    </>
  )
}
