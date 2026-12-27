import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { Button } from './Button'

const COPY_FEEDBACK_MS = 2_000

type CopyState = 'idle' | 'copied' | 'failed'

const COPY_FEEDBACK: Readonly<Record<CopyState, string>> = {
  idle: '',
  copied: 'Copied',
  failed: 'Copy failed',
}

/**
 * One shell command the user runs themselves, with a copy button that confirms the copy. A long
 * command wraps inside its box, so the end that names the step (`glab auth login --hostname …`
 * after its `env -u …` prefix) shows at every width; the button stays top right. It breaks at
 * spaces, and inside a word only when that word alone is wider than the box, so a host name a
 * person checks stays whole.
 */
export function CopyableCommand({ command }: { readonly command: string }) {
  const [state, setState] = useState<CopyState>('idle')

  useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(() => setState('idle'), COPY_FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [state])

  const copy = () => {
    try {
      api.copyToClipboard(command)
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  return (
    <div className="flex min-w-0 items-start gap-1 rounded-md border border-border bg-bg px-2 py-1">
      {/* 2px above a 16px line: the first line sits level with the 20px copy button. */}
      <code className="min-w-0 flex-1 py-0.5 font-mono text-xs leading-4 whitespace-pre-wrap wrap-anywhere text-text-secondary">
        {command}
      </code>
      <output
        aria-live="polite"
        className={cn(
          'shrink-0 py-0.5 text-xs leading-4',
          state === 'failed' ? 'text-error-text' : 'text-success',
        )}
      >
        {COPY_FEEDBACK[state]}
      </output>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Copy command"
        title="Copy command"
        onClick={copy}
      >
        {state === 'copied' ? (
          <Check className="size-3" aria-hidden="true" />
        ) : (
          <Copy className="size-3" aria-hidden="true" />
        )}
      </Button>
    </div>
  )
}
