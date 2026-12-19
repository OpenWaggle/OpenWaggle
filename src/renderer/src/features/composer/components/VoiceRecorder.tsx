import { ArrowUp, Loader2, Square, X } from 'lucide-react'
import { lazy, type RefObject, Suspense } from 'react'
import { VoiceVisualizer } from 'react-voice-visualizer'
import { useAppearanceName } from '@/shared/hooks/useAppearanceName'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { RenderErrorBoundary } from '@/shared/ui/RenderErrorBoundary'
import type { VoiceCaptureController } from '../hooks/useVoiceCapture'
import { formatVoiceDuration } from '../hooks/useVoiceCapture'
import { ComposerAttachButton } from './ComposerAttachButton'

/**
 * The download's progress shows only while voice input waits for the voice model (#464), so it is
 * no part of the chat surface's first load (`renderer.chat-surface.bytes`).
 */
const LazyVoiceModelDownloadProgress = lazy(() =>
  import('./VoiceModelDownloadProgress').then((module) => ({
    default: module.VoiceModelDownloadProgress,
  })),
)

const PROGRESS_PLACEHOLDER = <div className="min-w-0 flex-1" />

const INLINE_WAVEFORM_BAR_GAP_PX = 1
const INLINE_WAVEFORM_BAR_WIDTH_PX = 2
const INLINE_WAVEFORM_HEIGHT_PX = 40
const INLINE_WAVEFORM_BAR_RADIUS_PX = 5
const VISUALIZER_SPEED = 3
const PRIMARY_BAR_COLOR = '--color-text-primary'
const SECONDARY_BAR_COLOR = '--color-text-muted'

interface VoiceRecorderProps {
  readonly disabled?: boolean
  fileInputRef: RefObject<HTMLInputElement | null>
  voice: VoiceCaptureController
}

export function VoiceRecorder({ fileInputRef, voice, disabled }: VoiceRecorderProps) {
  const appearanceName = useAppearanceName()
  const preparing = voice.mode === 'preparing'
  const canSend = voice.mode === 'recording'

  return (
    <div className="flex h-11 items-center justify-between px-4">
      <div className="flex size-full items-center gap-3">
        <ComposerAttachButton
          fileInputRef={fileInputRef}
          {...(disabled === undefined ? {} : { disabled })}
        />

        {preparing ? (
          // A chunk that fails to load (an update swapped the hashed chunks) leaves the Cancel
          // button, and the space the progress takes keeps it in place meanwhile.
          <RenderErrorBoundary name="Voice model download" fallback={PROGRESS_PLACEHOLDER}>
            <Suspense fallback={PROGRESS_PLACEHOLDER}>
              <LazyVoiceModelDownloadProgress status={voice.modelStatus} />
            </Suspense>
          </RenderErrorBoundary>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
            <div className="relative flex h-9 flex-1 items-center overflow-hidden">
              <VoiceVisualizer
                key={appearanceName}
                {...buildInlineVisualizerProps(voice.visualizerControls, appearanceName)}
              />
            </div>

            <span className="w-10 text-right text-xs tabular-nums text-text-tertiary">
              {formatVoiceDuration(voice.elapsedSeconds)}
            </span>
          </div>
        )}

        {preparing ? (
          <Button
            variant="unstyled"
            type="button"
            onClick={voice.toggleVoice}
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-bg-tertiary text-text-primary transition-colors hover:bg-bg-hover"
            aria-label="Cancel voice input"
            title="Cancel voice input"
          >
            <X className="size-3.5" />
          </Button>
        ) : voice.mode === 'recording' ? (
          <Button
            variant="unstyled"
            type="button"
            onClick={voice.stopCapture}
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-bg-tertiary text-text-primary transition-colors hover:bg-bg-hover"
            aria-label="Stop recording"
            title="Stop recording"
          >
            <Square className="size-3.5" />
          </Button>
        ) : (
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-bg-tertiary text-text-tertiary">
            <Loader2 className="size-3.5 animate-spin" />
          </div>
        )}

        <Button
          variant="unstyled"
          type="button"
          onClick={voice.stopAndSend}
          disabled={disabled || !canSend}
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-full transition-colors',
            canSend
              ? 'bg-text-primary text-bg hover:bg-text-primary/90'
              : 'cursor-not-allowed border border-border bg-bg-tertiary',
          )}
          aria-label="Send recording"
          title="Send recording"
        >
          <ArrowUp className={cn('size-4', canSend ? 'text-bg' : 'text-text-muted')} />
        </Button>
      </div>
    </div>
  )
}

function resolvedVisualizerColors(appearanceName: ReturnType<typeof useAppearanceName>) {
  const appearanceRoot =
    document.querySelector<HTMLElement>(`:root[data-theme="${appearanceName}"]`) ??
    document.documentElement
  const styles = getComputedStyle(appearanceRoot)
  return {
    mainBarColor: styles.getPropertyValue(PRIMARY_BAR_COLOR).trim(),
    secondaryBarColor: styles.getPropertyValue(SECONDARY_BAR_COLOR).trim(),
  }
}

function buildInlineVisualizerProps(
  controls: VoiceCaptureController['visualizerControls'],
  appearanceName: ReturnType<typeof useAppearanceName>,
) {
  const colors = resolvedVisualizerColors(appearanceName)
  return {
    animateCurrentPick: true,
    backgroundColor: 'transparent',
    barWidth: INLINE_WAVEFORM_BAR_WIDTH_PX,
    canvasContainerClassName:
      '!m-0 !h-full !w-full !overflow-visible !bg-transparent !border-0 !rounded-none !p-0',
    controls,
    fullscreen: true,
    gap: INLINE_WAVEFORM_BAR_GAP_PX,
    height: INLINE_WAVEFORM_HEIGHT_PX,
    isAudioProcessingTextShown: false,
    isControlPanelShown: false,
    isDefaultUIShown: false,
    isDownloadAudioButtonShown: false,
    isProgressIndicatorOnHoverShown: false,
    isProgressIndicatorShown: false,
    isProgressIndicatorTimeOnHoverShown: false,
    isProgressIndicatorTimeShown: false,
    mainBarColor: colors.mainBarColor,
    mainContainerClassName: '!m-0 !h-full !w-full !bg-transparent !border-0 !p-0 !shadow-none',
    onlyRecording: false,
    rounded: INLINE_WAVEFORM_BAR_RADIUS_PX,
    secondaryBarColor: colors.secondaryBarColor,
    speed: VISUALIZER_SPEED,
    width: '100%',
  }
}
