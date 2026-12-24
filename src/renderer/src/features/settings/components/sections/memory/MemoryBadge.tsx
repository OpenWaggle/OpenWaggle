import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/cn'
import type { MemoryBadgeTone } from './memory-providers-format'

const TONE_CLASS: Readonly<Record<MemoryBadgeTone | 'accent', string>> = {
  neutral: 'border-border text-text-secondary',
  good: 'border-success/30 text-success',
  warning: 'border-warning/30 text-warning',
  error: 'border-error/30 text-error-text',
  accent: 'border-accent/40 bg-accent-fill/10 text-accent',
}

/** A quiet pill beside a note or a provider: "Read-only", "Local", "Needs setup". */
export function MemoryBadge(props: {
  readonly children: ReactNode
  readonly tone?: MemoryBadgeTone | 'accent'
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 text-xs whitespace-nowrap',
        TONE_CLASS[props.tone ?? 'neutral'],
      )}
    >
      {props.children}
    </span>
  )
}
