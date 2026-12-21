import { ChevronDown, ChevronUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'

/**
 * The original prompt caption above an Overview's Attempt cards (matching OpenChamber):
 * one truncated line by default, with Expand/Collapse when the prompt has multiple lines or
 * overflows its row.
 */
export function PromptCaption({
  prompt,
  label,
}: {
  readonly prompt: string
  /** Optional variant badge (`A`, `B`, …) when the group compares multiple prompts. */
  readonly label?: string
}) {
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const lineRef = useRef<HTMLParagraphElement | null>(null)
  const trimmed = prompt.trim()
  const multiline = trimmed.includes('\n')

  useEffect(() => {
    const element = lineRef.current
    if (!element || multiline || expanded || typeof ResizeObserver === 'undefined') return
    const measure = () => setOverflows(element.scrollWidth > element.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [expanded, multiline, trimmed])

  if (trimmed.length === 0 && !label) return null
  const canExpand = expanded || multiline || overflows

  return (
    <div data-testid="parallel-waggle-prompt-caption" className="min-w-0 flex-1">
      <div className="flex min-w-0 items-start gap-2">
        {label ? (
          <span
            aria-label={`Prompt variant ${label}`}
            className="mt-0.5 inline-flex h-5 min-w-5 flex-none items-center justify-center rounded border border-border bg-bg-tertiary px-1.5 text-xs font-semibold text-text-secondary"
          >
            {label}
          </span>
        ) : null}
        {expanded ? (
          <div className="min-w-0 flex-1">
            <p className="m-0 max-h-64 overflow-y-auto rounded-lg border border-border-light bg-bg-secondary/60 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-text-secondary">
              {trimmed}
            </p>
          </div>
        ) : (
          <p
            ref={lineRef}
            className="m-0 min-w-0 flex-1 truncate py-0.5 text-xs text-text-secondary"
          >
            {trimmed.replace(/\s+/gu, ' ')}
          </p>
        )}
        {canExpand ? (
          <Button
            variant="ghost"
            size="xs"
            aria-expanded={expanded}
            className="flex-none text-text-tertiary"
            rightIcon={
              expanded ? (
                <ChevronUp aria-hidden="true" className="size-3" />
              ) : (
                <ChevronDown aria-hidden="true" className="size-3" />
              )
            }
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? 'Collapse' : 'Expand'}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
