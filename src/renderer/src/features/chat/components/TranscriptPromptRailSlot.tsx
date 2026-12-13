import { lazy, Suspense } from 'react'
import { RenderErrorBoundary } from '@/shared/ui/RenderErrorBoundary'
import { PROMPT_RAIL_HOST, PROMPT_RAIL_MIN_PROMPTS } from '../lib/prompt-rail-host'
import type { PromptRailSlotInput } from '../lib/prompt-rail-input'
import { hasPrompts } from '../lib/transcript-rows'

// The rail is no part of a transcript's first paint, and most Sessions are too short to show one,
// so its code loads beside the chat surface only once a transcript needs it (ADR 0075).
const LazyTranscriptPromptRail = lazy(() =>
  import('./TranscriptPromptRail').then((module) => ({ default: module.TranscriptPromptRail })),
)

/** Mounts the prompt rail once the transcript has enough prompts for one (ADR 0075). */
export function TranscriptPromptRailSlot({ input, keys, session }: PromptRailSlotInput) {
  const remoteHistory = input.remoteHistory ?? null
  // History the Host still holds may carry the prompts the loaded rows lack.
  if (!remoteHistory && !hasPrompts(input.rows, PROMPT_RAIL_MIN_PROMPTS)) return null
  return (
    // A lazy chunk can fail to load (an update swapped the hashed chunks): the transcript stays.
    <RenderErrorBoundary name="Prompt rail" fallback={null}>
      <Suspense fallback={null}>
        <LazyTranscriptPromptRail
          rows={input.rows}
          keys={keys}
          session={session}
          remoteHistory={remoteHistory}
          host={PROMPT_RAIL_HOST}
        />
      </Suspense>
    </RenderErrorBoundary>
  )
}
