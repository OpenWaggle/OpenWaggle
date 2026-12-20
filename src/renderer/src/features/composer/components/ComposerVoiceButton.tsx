import { Loader2, Mic } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { VoiceRecorderMode } from '../hooks/useVoiceCapture'

interface ComposerVoiceButtonProps {
  readonly disabled?: boolean
  readonly mode: VoiceRecorderMode
  readonly onToggleVoice: () => void
}

export function ComposerVoiceButton({ mode, onToggleVoice, disabled }: ComposerVoiceButtonProps) {
  const isListening = mode === 'recording'
  const isTranscribing = mode === 'transcribing'

  return (
    <Button
      variant="unstyled"
      type="button"
      onClick={onToggleVoice}
      disabled={disabled || isTranscribing}
      className={cn(
        // As big as the toolbar's other buttons with a coarse pointer, so their hit areas do not meet.
        'flex size-5 items-center justify-center transition-colors pointer-coarse:size-8',
        getVoiceButtonTone(isTranscribing, isListening),
      )}
      // Named, not only titled: a tooltip is the name of last resort.
      aria-label={getVoiceButtonTitle(mode)}
      title={getVoiceButtonTitle(mode)}
    >
      {isTranscribing ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />}
    </Button>
  )
}

function getVoiceButtonTone(isTranscribing: boolean, isListening: boolean) {
  if (isTranscribing) return 'cursor-not-allowed text-text-tertiary'
  return isListening ? 'text-accent' : 'text-text-secondary hover:text-text-primary'
}

function getVoiceButtonTitle(mode: VoiceRecorderMode) {
  if (mode === 'transcribing') return 'Transcribing audio'
  if (mode === 'preparing') return 'Cancel voice input'
  return mode === 'recording' ? 'Stop voice input' : 'Start voice input'
}
