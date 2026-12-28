import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react'
import { useState } from 'react'
import { useCopyToClipboard } from '@/shared/hooks/useCopyToClipboard'
import { cn } from '@/shared/lib/cn'
import {
  formatCompactByteSize,
  type StructuredJsonSummary,
  type StructuredJsonViewMode,
} from '@/shared/lib/structured-json'
import { Button } from './Button'
import { StructuredJsonTree } from './StructuredJsonTree'
import { StructuredPayload } from './StructuredPayload'

function entryUnitLabel(summary: StructuredJsonSummary) {
  if (summary.isArray) {
    return summary.entryCount === 1 ? 'item' : 'items'
  }
  return summary.entryCount === 1 ? 'key' : 'keys'
}

function ModeButtons({
  mode,
  onChange,
}: {
  readonly mode: StructuredJsonViewMode
  readonly onChange: (mode: StructuredJsonViewMode) => void
}) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-md border border-border bg-bg p-0.5">
      <Button
        variant={mode === 'tree' ? 'subtle' : 'ghost'}
        size="none"
        radius="sm"
        aria-pressed={mode === 'tree'}
        onClick={() => onChange('tree')}
        className={cn(
          'px-2 py-0.5 text-2xs',
          mode === 'tree' ? 'text-text-primary' : 'text-text-tertiary',
        )}
      >
        Tree
      </Button>
      <Button
        variant={mode === 'source' ? 'subtle' : 'ghost'}
        size="none"
        radius="sm"
        aria-pressed={mode === 'source'}
        onClick={() => onChange('source')}
        className={cn(
          'px-2 py-0.5 text-2xs',
          mode === 'source' ? 'text-text-primary' : 'text-text-tertiary',
        )}
      >
        Source
      </Button>
    </div>
  )
}

function ExpandToggleButton({
  isExpanded,
  onToggle,
}: {
  readonly isExpanded: boolean
  readonly onToggle: () => void
}) {
  return (
    <Button
      variant="secondary"
      size="none"
      radius="sm"
      aria-expanded={isExpanded}
      onClick={onToggle}
      className="px-2 py-0.5 text-2xs"
    >
      {isExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      <span>{isExpanded ? 'Collapse' : 'Expand'}</span>
    </Button>
  )
}

function JsonCardBody({
  isExpanded,
  mode,
  value,
  serialized,
  previewText,
  bodyClassName,
}: {
  readonly isExpanded: boolean
  readonly mode: StructuredJsonViewMode
  readonly value: object
  readonly serialized: string
  readonly previewText: string
  readonly bodyClassName?: string
}) {
  if (!isExpanded) {
    return (
      <div className="truncate border-t border-border bg-bg px-2.5 py-1.5 font-mono text-2xs text-text-muted">
        {previewText}
      </div>
    )
  }
  if (mode === 'tree') {
    return (
      <StructuredJsonTree value={value} {...(bodyClassName ? { className: bodyClassName } : {})} />
    )
  }
  return (
    <StructuredPayload
      value={value}
      serialized={serialized}
      ariaLabel="Formatted JSON"
      className={cn('max-h-80 rounded-none border-0', bodyClassName)}
    />
  )
}

/**
 * Collapsible JSON card offering both an interactive Tree inspector (with embedded-JSON
 * unwrapping) and truthful syntax-highlighted Source via `StructuredPayload`.
 */
export function StructuredJsonCard({
  value,
  serialized,
  summary,
  alwaysExpanded = false,
  className,
  bodyClassName,
}: {
  readonly value: object
  readonly serialized: string
  readonly summary: StructuredJsonSummary
  readonly alwaysExpanded?: boolean
  readonly className?: string
  readonly bodyClassName?: string
}) {
  const [expanded, setExpanded] = useState(alwaysExpanded || summary.defaultExpanded)
  const [mode, setMode] = useState<StructuredJsonViewMode>(summary.defaultMode)
  const { copied, copy } = useCopyToClipboard()
  const isExpanded = alwaysExpanded || expanded

  return (
    <div
      data-structured-json-card
      className={cn(
        'min-w-0 overflow-hidden rounded-lg border border-border-light bg-bg',
        className,
      )}
    >
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 bg-bg-secondary px-2.5 py-1.5',
          isExpanded && 'border-b border-border',
        )}
      >
        <div className="flex min-w-0 items-center gap-2 text-xs text-text-tertiary">
          <span className="rounded border border-border-light bg-bg-tertiary px-1.5 py-0.5 font-mono text-2xs font-medium text-text-primary">
            JSON
          </span>
          <span className="truncate">
            {summary.entryCount} {entryUnitLabel(summary)} ·{' '}
            {formatCompactByteSize(summary.byteSize)}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {isExpanded ? <ModeButtons mode={mode} onChange={setMode} /> : null}
          <Button
            variant="ghost"
            size="none"
            radius="sm"
            aria-label="Copy formatted JSON"
            onClick={() => copy(serialized)}
            className="px-1.5 py-0.5 text-2xs text-text-tertiary"
          >
            {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
          </Button>
          {alwaysExpanded ? null : (
            <ExpandToggleButton
              isExpanded={isExpanded}
              onToggle={() => setExpanded((previous) => !previous)}
            />
          )}
        </div>
      </div>
      <JsonCardBody
        isExpanded={isExpanded}
        mode={mode}
        value={value}
        serialized={serialized}
        previewText={summary.previewText}
        {...(bodyClassName ? { bodyClassName } : {})}
      />
    </div>
  )
}
