import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'

const COPIED_FOR_MS = 2000

/*
 * Not `useCopyToClipboard`: the chat holds that hook in one of its chunks, and the check log's chunk
 * importing it split it into a chunk of its own, which the chat surface then loads
 * (renderer.chat-surface.bytes).
 */
function useCopied() {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_FOR_MS)
    return () => clearTimeout(timer)
  }, [copied])
  return {
    copied,
    copy: (text: string) => {
      api.copyToClipboard(text)
      setCopied(true)
    },
  }
}

/**
 * An icon button that copies `text`, says so for a moment, and names what it copies.
 * `label` reads "Copy the branch name" and becomes "Copied" while the check shows.
 */
export function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const { copied, copy } = useCopied()
  return (
    <>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        title={copied ? 'Copied' : label}
        onClick={() => copy(text)}
      >
        {copied ? (
          <Check className="size-3 text-success" aria-hidden="true" />
        ) : (
          <Copy className="size-3" aria-hidden="true" />
        )}
      </Button>
      <output aria-live="polite" className="sr-only">
        {copied ? 'Copied' : ''}
      </output>
    </>
  )
}
