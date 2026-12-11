import { createContext, type RefObject, useContext, useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { observeInterfaceScale } from '@/shared/lib/appearance-preferences-runtime'

/**
 * Below this many `rem` of width or height the chat surface is small (`docs/specs/session-pop-out.md`,
 * "The chat surface at small sizes"). `ChatPanel` marks the surface `data-chat-narrow` and
 * `data-chat-short` from this, and `globals.css`'s `chat-short` and `chat-small` variants and its
 * `[data-chat-short]` rules key on those marks.
 */
export const CHAT_SURFACE_COMPACT_REM = 30

export interface ChatSurfaceSize {
  /** Narrower than `CHAT_SURFACE_COMPACT_REM`. */
  readonly narrow: boolean
  /** Shorter than `CHAT_SURFACE_COMPACT_REM`: docked cards start as one line. */
  readonly short: boolean
}

const ROOMY: ChatSurfaceSize = { narrow: false, short: false }

/** The size class of the chat surface a component is in; roomy outside one. */
export const ChatSurfaceSizeContext = createContext<ChatSurfaceSize>(ROOMY)

export function useChatSurfaceSize() {
  return useContext(ChatSurfaceSizeContext)
}

/** The marks on the chat surface that `globals.css`'s `chat-*` variants key on. */
export function chatSurfaceMarks(size: ChatSurfaceSize) {
  return {
    'data-chat-narrow': size.narrow ? 'true' : undefined,
    'data-chat-short': size.short ? 'true' : undefined,
  }
}

/** The size class of `width` by `height` CSS pixels, with `rem` CSS pixels to the rem. */
export function chatSurfaceSizeOf(width: number, height: number, rem: number) {
  // An element not laid out yet (or in a test document) has no size: it is not small.
  if (width === 0 || height === 0 || rem === 0) return ROOMY
  const size: ChatSurfaceSize = {
    narrow: width / rem < CHAT_SURFACE_COMPACT_REM,
    short: height / rem < CHAT_SURFACE_COMPACT_REM,
  }
  return size
}

/**
 * The custom property on the chat surface that holds its height in CSS pixels: `globals.css` takes
 * its shares of the chat's height from it, as a size container's `cqh` would give them, without
 * the cost a size container adds to every layout pass in the chat.
 */
const CHAT_BLOCK_SIZE_PROPERTY = '--chat-block-size'

/**
 * The tallest chat height any share in `globals.css` reads: the choice list's 40% reaches its
 * 16rem cap there, and the short chat's shares apply under 30rem only. A taller chat is written as
 * this height, so resizing it writes nothing: each write restyles the whole chat, the transcript
 * included, which made a drag of the window's edge drop frames.
 */
const CHAT_BLOCK_SIZE_MAX_REM = 40

function rootRem() {
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
}

function writeBlockSize(element: HTMLElement, rem: number) {
  // Not laid out yet: the stylesheet's fallback, the window's height, stands.
  if (element.clientHeight === 0) return
  // A rem not known yet (no stylesheet) caps nothing.
  const cap = rem > 0 ? CHAT_BLOCK_SIZE_MAX_REM * rem : Number.POSITIVE_INFINITY
  const value = `${String(Math.min(element.clientHeight, cap))}px`
  if (element.style.getPropertyValue(CHAT_BLOCK_SIZE_PROPERTY) === value) return
  element.style.setProperty(CHAT_BLOCK_SIZE_PROPERTY, value)
}

/**
 * Measures the chat surface's size class: in `rem`, so it changes when the chat is resized and when
 * the interface scale changes the rem. Measured before the first paint of each size, as
 * `useSessionSummarySpace` does, so neither a `chat-*` class nor a folded card shows a frame late.
 * The same measure writes the chat's height to `CHAT_BLOCK_SIZE_PROPERTY`, outside React, so a
 * resize within one size class renders nothing, and only when it changes what a share reads
 * (`CHAT_BLOCK_SIZE_MAX_REM`).
 */
export function useObservedChatSurfaceSize(surfaceRef: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<ChatSurfaceSize>(ROOMY)
  useLayoutEffect(() => {
    const element = surfaceRef.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const rem = rootRem()
      writeBlockSize(element, rem)
      const next = chatSurfaceSizeOf(element.clientWidth, element.clientHeight, rem)
      setSize((current) =>
        current.narrow === next.narrow && current.short === next.short ? current : next,
      )
    }
    const observer = new ResizeObserver(() => flushSync(measure))
    observer.observe(element)
    const stopScale = observeInterfaceScale(measure)
    return () => {
      observer.disconnect()
      stopScale()
    }
  }, [surfaceRef])
  return size
}
