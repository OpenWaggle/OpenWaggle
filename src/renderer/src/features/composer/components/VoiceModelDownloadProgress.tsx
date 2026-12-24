import type { VoiceModelStatus } from '@shared/types/voice'
import { Loader2 } from 'lucide-react'

const PERCENT_MAX = 100

/** The download's whole percent, or `null` while its size is not known. */
export function voiceModelDownloadPercent(status: VoiceModelStatus) {
  if (status.state !== 'downloading' || status.totalBytes <= 0) return null
  const share = status.loadedBytes / status.totalBytes
  return Math.min(PERCENT_MAX, Math.floor(share * PERCENT_MAX))
}

function progressLabel(status: VoiceModelStatus) {
  const percent = voiceModelDownloadPercent(status)
  if (percent !== null) return `Downloading voice model… ${String(percent)}%`
  if (status.state === 'downloading') return 'Downloading voice model…'
  return 'Preparing voice model…'
}

/**
 * What voice input shows while it waits for the voice model (#464): the download's progress, and
 * that recording starts once the model is there.
 */
export function VoiceModelDownloadProgress({ status }: { readonly status: VoiceModelStatus }) {
  const percent = voiceModelDownloadPercent(status)
  const label = progressLabel(status)
  return (
    <div data-qa="voice-model-download" className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2 text-xs text-text-secondary">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-text-tertiary" aria-hidden="true" />
        <span className="shrink-0 tabular-nums">{label}</span>
        <span className="truncate text-text-tertiary">Recording starts when it is ready.</span>
      </div>
      <div
        role="progressbar"
        aria-label="Voice model download"
        aria-valuemin={0}
        aria-valuemax={PERCENT_MAX}
        {...(percent === null ? {} : { 'aria-valuenow': percent })}
        className="h-1 overflow-hidden rounded-full bg-bg-tertiary"
      >
        {percent === null ? (
          <span className="attachment-progress-indeterminate block h-full w-1/3 rounded-full bg-accent-fill" />
        ) : (
          <div className="h-full bg-accent-fill" style={{ width: `${String(percent)}%` }} />
        )}
      </div>
    </div>
  )
}
