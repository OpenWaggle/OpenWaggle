import { lazy, Suspense, useEffect, useState } from 'react'
import { RenderErrorBoundary } from '@/shared/ui/RenderErrorBoundary'
import { endsSelection } from '../lib/transcript-selection-end'
import { TRANSCRIPT_SELECTION_HOST } from '../lib/transcript-selection-host'
import { loadTranscriptSelectionChunk } from './transcript-selection-chunk-loader'

const LazyTranscriptSelectionToolbar = lazy(() =>
  loadTranscriptSelectionChunk().then((module) => ({ default: module.TranscriptSelectionToolbar })),
)

const hasSelection = () => document.getSelection()?.isCollapsed === false
const SELECTION_EVENTS = ['selectionchange', 'mouseup', 'keyup'] as const

/**
 * Mounts the transcript's selection toolbar once a selection first ends, with its code fetched
 * while that selection is made: quoting and copying is no part of a transcript's first paint.
 */
export function TranscriptSelectionToolbarSlot() {
  const [wanted, setWanted] = useState(false)

  useEffect(() => {
    if (wanted) return undefined
    const listening = new AbortController()
    // Fetched while the selection is made, mounted once it ends as the toolbar's own release does.
    // A failed fetch is left for the mount to report: lazy() awaits the import, and the boundary
    // catches its failure.
    const onSelection = (event: Event) => {
      if (!hasSelection()) return
      if (event.type === 'selectionchange') {
        void loadTranscriptSelectionChunk().catch(() => null)
        return
      }
      if (endsSelection(event)) setWanted(true)
    }
    for (const type of SELECTION_EVENTS) {
      document.addEventListener(type, onSelection, { signal: listening.signal })
    }
    return () => listening.abort()
  }, [wanted])

  if (!wanted) return null
  return (
    // A lazy chunk can fail to load (an update swapped the hashed chunks): the transcript stays.
    <RenderErrorBoundary name="Selection toolbar" fallback={null}>
      <Suspense fallback={null}>
        <LazyTranscriptSelectionToolbar host={TRANSCRIPT_SELECTION_HOST} />
      </Suspense>
    </RenderErrorBoundary>
  )
}
