import { type RefObject, useLayoutEffect, useState } from 'react'
import { widestTextWidth } from '@/shared/hooks/useTextWouldClip'

/** Why Resume does nothing, said on the line rather than only in Resume's tooltip. */
export const HEAD_NEEDS_YOU_COPY = 'The first message needs you'
/** The same where the sentence does not fit the line. */
export const HEAD_NEEDS_YOU_SHORT = 'Needs you'
/** Resume's word, which goes where even "Needs you" does not fit. */
export const RESUME_WORD = 'Resume'
/** The warning's text and Resume's word, as the probes that measure them set them. */
const NEEDS_YOU_TEXT_CLASS = 'text-xs'
const RESUME_WORD_CLASS = 'text-xs font-semibold'
/** Set on Resume while it shows as its icon alone. */
export const RESUME_ICON_ONLY_ATTRIBUTE = 'data-icon-only'

/**
 * What the paused line says: the sentence, "Needs you", or "Needs you" with Resume as its icon.
 */
export type NeedsYouFit = 'sentence' | 'short' | 'resume-icon'

/**
 * What fits the paused line's label (`labelRef`) beside Resume (`resumeRef`), kept current as the
 * label resizes and as the interface scale changes. The sentence where it fits, else "Needs you",
 * else "Needs you" with Resume as its icon: in the main window at 800 × 600 at 125% the label had
 * 55px and "Needs you" is 74px. While Resume shows its icon alone, its word's room is the label's,
 * so the label is measured as it would be with the word, and the line does not flip between the
 * two. Unmeasured, with no width yet, the sentence fits.
 */
export function useNeedsYouFit(
  labelRef: RefObject<HTMLElement | null>,
  resumeRef: RefObject<HTMLElement | null>,
  needsYou: boolean,
) {
  const [fit, setFit] = useState<NeedsYouFit>('sentence')
  useLayoutEffect(() => {
    const label = labelRef.current
    if (!needsYou || !label) return
    const root = document.documentElement
    // The texts' widths change only with the interface's font, which the root's style sets.
    let measured: {
      readonly font: string
      readonly sentence: number
      readonly short: number
      readonly word: number
    } | null = null
    const measure = () => {
      const font = root.getAttribute('style') ?? ''
      if (measured?.font !== font) {
        measured = {
          font,
          sentence: widestTextWidth(label, [HEAD_NEEDS_YOU_COPY], NEEDS_YOU_TEXT_CLASS),
          short: widestTextWidth(label, [HEAD_NEEDS_YOU_SHORT], NEEDS_YOU_TEXT_CLASS),
          word: widestTextWidth(label, [RESUME_WORD], RESUME_WORD_CLASS),
        }
      }
      const width = label.clientWidth
      if (width === 0) return
      const resume = resumeRef.current
      const wordRoom =
        resume?.hasAttribute(RESUME_ICON_ONLY_ATTRIBUTE) === true
          ? measured.word + (Number.parseFloat(getComputedStyle(resume).columnGap) || 0)
          : 0
      const room = width - wordRoom
      if (measured.sentence <= room) setFit('sentence')
      else setFit(measured.short <= room ? 'short' : 'resume-icon')
    }
    measure()
    const resized = new ResizeObserver(measure)
    resized.observe(label)
    // A new interface scale that leaves the label's width as it was still changes the texts'.
    const restyled = new MutationObserver(measure)
    restyled.observe(root, { attributeFilter: ['style'] })
    return () => {
      resized.disconnect()
      restyled.disconnect()
    }
  }, [labelRef, resumeRef, needsYou])
  return fit
}
