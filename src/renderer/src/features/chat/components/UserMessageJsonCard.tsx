import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import {
  formatCompactByteSize,
  type StructuredJsonSummary,
  type StructuredJsonViewMode,
} from '@/shared/lib/structured-json'
import type { UserMessagePreviewHost } from '../lib/user-message-preview-host-types'
import { UserMessageJsonTree } from './UserMessageJsonTree'

const COPY_FEEDBACK_MS = 1_500

function entryUnitLabel(summary: StructuredJsonSummary) {
  if (summary.isArray) {
    return summary.entryCount === 1 ? 'item' : 'items'
  }
  return summary.entryCount === 1 ? 'key' : 'keys'
}

function nextModeForKey(key: string, current: StructuredJsonViewMode) {
  if (key === 'Home') return 'tree' as const
  if (key === 'End') return 'source' as const
  if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowUp') {
    return current === 'tree' ? ('source' as const) : ('tree' as const)
  }
  return null
}

/**
 * Compact `Tree` / `Source` segmented switch following OpenWaggle's `SegmentedRadioGroup`
 * WAI-ARIA radio-group pattern and ADR 0105 light-surface step, kept inside the lazy chunk so
 * `SegmentedRadioGroup` is not split out of settings into the chat-ready graph.
 */
export function JsonViewModeSwitch({
  mode,
  host,
  onChange,
}: {
  readonly mode: StructuredJsonViewMode
  readonly host: UserMessagePreviewHost
  readonly onChange: (mode: StructuredJsonViewMode) => void
}) {
  const { Button, cn } = host
  const treeRef = useRef<HTMLButtonElement>(null)
  const sourceRef = useRef<HTMLButtonElement>(null)

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: StructuredJsonViewMode) {
    const next = nextModeForKey(event.key, current)
    if (next === null) return
    event.preventDefault()
    if (next === 'tree') treeRef.current?.focus()
    else sourceRef.current?.focus()
    onChange(next)
  }

  return (
    <div
      role="radiogroup"
      data-surface="card"
      aria-label="JSON view mode"
      className="flex shrink-0 rounded-md border border-border bg-bg-secondary p-0.5"
    >
      <Button
        ref={treeRef}
        type="button"
        role="radio"
        aria-checked={mode === 'tree'}
        tabIndex={mode === 'tree' ? 0 : -1}
        size="none"
        variant="ghost"
        radius="sm"
        className={cn(
          'h-6 px-2 text-xs',
          mode === 'tree' && 'bg-bg-hover text-text-primary shadow-sm',
        )}
        onClick={() => onChange('tree')}
        onKeyDown={(event) => handleKeyDown(event, 'tree')}
      >
        Tree
      </Button>
      <Button
        ref={sourceRef}
        type="button"
        role="radio"
        aria-checked={mode === 'source'}
        tabIndex={mode === 'source' ? 0 : -1}
        size="none"
        variant="ghost"
        radius="sm"
        className={cn(
          'h-6 px-2 text-xs',
          mode === 'source' && 'bg-bg-hover text-text-primary shadow-sm',
        )}
        onClick={() => onChange('source')}
        onKeyDown={(event) => handleKeyDown(event, 'source')}
      >
        Source
      </Button>
    </div>
  )
}

/** Shared JSON Tree / Source body used by both `UserMessageJsonCard` and `AttachmentPreviewModal`. */
export function UserMessageJsonBody({
  mode,
  value,
  serialized,
  host,
  treeClassName,
  sourceClassName,
  ariaLabel = 'Formatted JSON',
}: {
  readonly mode: StructuredJsonViewMode
  readonly value: object
  readonly serialized: string
  readonly host: UserMessagePreviewHost
  readonly treeClassName?: string
  readonly sourceClassName?: string
  readonly ariaLabel?: string
}) {
  if (mode === 'tree') {
    return (
      <UserMessageJsonTree
        value={value}
        host={host}
        {...(treeClassName ? { className: treeClassName } : {})}
      />
    )
  }
  const { StructuredPayload, cn } = host
  return (
    <StructuredPayload
      value={value}
      serialized={serialized}
      ariaLabel={ariaLabel}
      className={cn('rounded-none border-0', sourceClassName ?? 'max-h-80 bg-transparent')}
    />
  )
}

/** Collapsible Tree + Source JSON card rendered inside the lazy user-message preview chunk. */
export function UserMessageJsonCard({
  value,
  serialized,
  summary,
  host,
  className,
}: {
  readonly value: object
  readonly serialized: string
  readonly summary: StructuredJsonSummary
  readonly host: UserMessagePreviewHost
  readonly className?: string
}) {
  const [expanded, setExpanded] = useState(summary.defaultExpanded)
  const [mode, setMode] = useState<StructuredJsonViewMode>(summary.defaultMode)
  const [copied, setCopied] = useState(false)
  const { Button, cn, icons } = host
  const { Check, ChevronRight, Copy } = icons
  const summaryText = `${String(summary.entryCount)} ${entryUnitLabel(summary)} · ${formatCompactByteSize(summary.byteSize)}`

  useEffect(() => {
    if (!copied) return
    const timer = globalThis.setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
    return () => globalThis.clearTimeout(timer)
  }, [copied])

  function handleCopy() {
    host.copyText(serialized)
    setCopied(true)
  }

  return (
    <div
      data-structured-json-card
      data-surface="card"
      className={cn(
        'min-w-0 overflow-hidden rounded-lg border border-border bg-bg-secondary/60',
        className,
      )}
    >
      <div
        className={cn(
          'flex items-center justify-between gap-2 px-3 py-1.5',
          expanded && 'border-b border-border',
        )}
      >
        <Button
          variant="unstyled"
          type="button"
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} JSON (${summaryText})`}
          onClick={() => setExpanded((previous) => !previous)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left transition-colors hover:text-text-primary"
        >
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-text-muted transition-transform',
              expanded && 'rotate-90',
            )}
          />
          <span className="shrink-0 font-mono text-xs text-text-secondary">JSON</span>
          <span className="truncate text-xs text-text-muted">{summaryText}</span>
        </Button>
        <div className="flex shrink-0 items-center gap-2.5">
          {expanded ? <JsonViewModeSwitch mode={mode} host={host} onChange={setMode} /> : null}
          <Button
            variant="unstyled"
            type="button"
            aria-label="Copy formatted JSON"
            onClick={handleCopy}
            className="flex shrink-0 items-center gap-1 text-xs text-text-muted transition-colors hover:text-text-secondary"
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </Button>
        </div>
      </div>
      {expanded ? (
        <UserMessageJsonBody mode={mode} value={value} serialized={serialized} host={host} />
      ) : (
        <div className="truncate border-t border-border px-3 py-1.5 font-mono text-xs text-text-muted">
          {summary.previewText}
        </div>
      )}
    </div>
  )
}
