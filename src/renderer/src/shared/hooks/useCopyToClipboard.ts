import { useEffect, useRef, useState } from 'react'
import { api } from '@/shared/lib/ipc'

const FEEDBACK_DURATION_MS = 2000

export function useCopyToClipboard() {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])

  /** Copies `text`; with `html`, as formatted text whose plain text is `text`. */
  function copy(text: string, html?: string) {
    if (html === undefined) api.copyToClipboard(text)
    else api.copyRichTextToClipboard(text, html)
    setCopied(true)

    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
    }
    timerRef.current = setTimeout(() => {
      setCopied(false)
      timerRef.current = null
    }, FEEDBACK_DURATION_MS)
  }

  return { copied, copy }
}
