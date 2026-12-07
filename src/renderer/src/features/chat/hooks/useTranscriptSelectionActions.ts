import { useEffect, useRef, useState } from 'react'
import { rangeClipboardContent } from '../lib/transcript-clipboard'
import { appendTranscriptQuoteToComposer } from '../lib/transcript-quote-composer'
import { reachesQuotablePart, transcriptQuoteExcerpts } from '../lib/transcript-quote-selection'
import type { TranscriptSelectionHost } from '../lib/transcript-selection-input'

/** Where the toolbar shows, and whether the selection holds anything to quote. */
export interface TranscriptSelectionToolbarState {
  readonly left: number
  readonly top: number
  readonly canQuote: boolean
}

const VIEWPORT_GUTTER = 8
const SELECTION_GAP = 6
/** The toolbar's size before it has rendered once, to keep it on screen. */
const TOOLBAR_WIDTH = 168
const TOOLBAR_HEIGHT = 30
/** How far left of the selection's end the toolbar starts, so it sits under the last words. */
const TOOLBAR_END_OFFSET = 24
/** Keys that grow or shrink a selection from the keyboard. */
const SELECTION_KEYS: ReadonlySet<string> = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum))
}

/** The document's selection, when it reaches an agent reply or its reasoning. */
function quotableSelection(host: TranscriptSelectionHost) {
  const selection = document.getSelection()
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  return reachesQuotablePart(range, host) ? range : null
}

/** The selection's last line box; an element's box where the browser gives a range none. */
function selectionEndRect(range: Range) {
  const rects = typeof range.getClientRects === 'function' ? [...range.getClientRects()] : []
  const last = rects.at(-1)
  if (last !== undefined) return last
  const end = range.endContainer
  return (end instanceof Element ? end : end.parentElement)?.getBoundingClientRect() ?? null
}

function toolbarState(range: Range, toolbar: HTMLElement | null, canQuote: boolean) {
  const rect = selectionEndRect(range)
  if (rect === null || rect.bottom < 0 || rect.top > window.innerHeight) return null
  const width = toolbar?.offsetWidth || TOOLBAR_WIDTH
  const height = toolbar?.offsetHeight || TOOLBAR_HEIGHT
  const below = rect.bottom + SELECTION_GAP
  const top =
    below + height <= window.innerHeight - VIEWPORT_GUTTER
      ? below
      : rect.top - SELECTION_GAP - height
  const state: TranscriptSelectionToolbarState = {
    left: clamp(
      rect.right - TOOLBAR_END_OFFSET,
      VIEWPORT_GUTTER,
      window.innerWidth - VIEWPORT_GUTTER - width,
    ),
    top: clamp(top, VIEWPORT_GUTTER, window.innerHeight - VIEWPORT_GUTTER - height),
    canQuote,
  }
  return state
}

/** Adds the selection to the draft as a Transcript quote, and says how that went. */
async function quoteSelection(range: Range, host: TranscriptSelectionHost) {
  try {
    const payload = await appendTranscriptQuoteToComposer(range, host)
    return payload === null
      ? {
          message: 'Only an agent reply or its reasoning can be quoted.',
          variant: 'error' as const,
        }
      : { message: 'Added the quote to chat.', variant: 'success' as const }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The quote could not be added.'
    return { message, variant: 'error' as const }
  }
}

/**
 * The transcript's selection toolbar: shown when a mouse or keyboard selection that reaches an
 * agent reply or its reasoning ends, kept beside the selection while the transcript scrolls, and
 * closed when the selection goes, on Escape, or after an action. Mounted by the selection that
 * first reached the transcript, it shows for that one at once.
 */
export function useTranscriptSelectionActions(host: TranscriptSelectionHost) {
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const [toolbar, setToolbar] = useState<TranscriptSelectionToolbarState | null>(null)
  // A second click while the Host prepares the quote would add it twice.
  const addingRef = useRef(false)

  useEffect(() => {
    let frame: number | null = null
    const place = (onlyWhenShown: boolean) => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        frame = null
        const range = quotableSelection(host)
        setToolbar((shown) => {
          if (range === null || (onlyWhenShown && shown === null)) return null
          // Moving the toolbar keeps what it found; only a new selection is read for quotes again.
          const canQuote =
            onlyWhenShown && shown !== null
              ? shown.canQuote
              : transcriptQuoteExcerpts(range, host).length > 0
          return toolbarState(range, toolbarRef.current, canQuote)
        })
      })
    }
    const fromToolbar = (target: EventTarget | null) =>
      target instanceof Node && toolbarRef.current?.contains(target) === true
    const onMouseUp = (event: MouseEvent) => {
      if (event.button === 0 && !fromToolbar(event.target)) place(false)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      const selectsAll = event.key.toLowerCase() === 'a' && (event.metaKey || event.ctrlKey)
      if ((event.shiftKey && SELECTION_KEYS.has(event.key)) || selectsAll) place(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setToolbar(null)
    }
    const onSelectionChange = () => {
      if (quotableSelection(host) === null) setToolbar(null)
    }
    const onMove = () => place(true)
    place(false)
    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  }, [host])

  const addToChat = async () => {
    const range = quotableSelection(host)
    if (range === null || addingRef.current) return
    addingRef.current = true
    const outcome = await quoteSelection(range, host)
    addingRef.current = false
    if (outcome.variant === 'success') {
      document.getSelection()?.removeAllRanges()
      setToolbar(null)
    }
    host.showToast(outcome.message, outcome.variant)
  }

  const copy = () => {
    const range = quotableSelection(host)
    if (range === null) return
    const { text, html } = rangeClipboardContent(range)
    if (text.length === 0) return
    host.copyRichText(text, html)
    setToolbar(null)
    host.showToast('Copied the selection.', 'success')
  }

  return { toolbar, toolbarRef, addToChat, copy }
}
