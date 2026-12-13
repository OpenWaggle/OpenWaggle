import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { useEffect, useRef } from 'react'

const COMPOSER_MAX_HEIGHT_PX = 300

function getAutoResizeBaseCssText(element: HTMLElement) {
  return element.style.cssText
    .replaceAll(/(?:^|;)\s*(?:height|overflow-y)\s*:[^;]*/g, '')
    .replace(/^;+|;+$/g, '')
}

/**
 * The most the editor grows to: 300px, or less where the stylesheet caps it, as a short chat does
 * (`globals.css`, `docs/specs/session-pop-out.md` "The chat surface at small sizes").
 */
function maximumHeight(element: HTMLElement) {
  const styled = Number.parseFloat(getComputedStyle(element).maxHeight)
  return Number.isFinite(styled) ? Math.min(styled, COMPOSER_MAX_HEIGHT_PX) : COMPOSER_MAX_HEIGHT_PX
}

/**
 * Sets the editor's height to its text's, up to 300px, and returns the text's height. The
 * stylesheet's cap is left to clamp the box, so when the chat grows the editor grows with it
 * without a new measure.
 */
function adjustHeight(element: HTMLElement) {
  const baseCssText = getAutoResizeBaseCssText(element)
  element.style.cssText = `${baseCssText};height:auto;`
  const textHeight = element.scrollHeight
  const height = Math.min(textHeight, COMPOSER_MAX_HEIGHT_PX)
  const overflowY = textHeight > maximumHeight(element) ? 'auto' : 'hidden'
  element.style.cssText = `${baseCssText};height:${String(height)}px;overflow-y:${overflowY};`
  return textHeight
}

/**
 * Auto-resizes the Lexical ContentEditable container based on content height.
 * Caps at COMPOSER_MAX_HEIGHT_PX and adds overflow-y-auto when exceeded.
 *
 * Measuring forces a layout, so it runs only when the height can change: an update that changed
 * the text (not one that only moved the selection), or a change of the editor's width, which
 * rewraps it. A change of height alone is the stylesheet's cap moving with the chat's height: the
 * text then scrolls only while the box is shorter than it, and nothing is measured.
 */
export function AutoResizePlugin() {
  const [editor] = useLexicalComposerContext()
  const rootRef = useRef<HTMLElement | null>(null)
  // The text's height when it was last measured.
  const textHeightRef = useRef(0)

  useEffect(() => {
    const rootElement = editor.getRootElement()
    if (!rootElement) return
    rootRef.current = rootElement

    let measuredWidth: number | null = null
    const observer = new ResizeObserver((entries) => {
      const box = entries.at(-1)?.contentRect
      if (!box) return
      if (box.width !== measuredWidth) {
        measuredWidth = box.width
        textHeightRef.current = adjustHeight(rootElement)
        return
      }
      rootElement.style.overflowY = textHeightRef.current > box.height ? 'auto' : 'hidden'
    })
    observer.observe(rootElement)
    return () => observer.disconnect()
  }, [editor])

  useEffect(() => {
    return editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
      if (dirtyElements.size === 0 && dirtyLeaves.size === 0) return
      if (rootRef.current) textHeightRef.current = adjustHeight(rootRef.current)
    })
  }, [editor])

  return null
}
