import { useEffect, useState } from 'react'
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

function ModeButtons({
  mode,
  host,
  onChange,
}: {
  readonly mode: StructuredJsonViewMode
  readonly host: UserMessagePreviewHost
  readonly onChange: (mode: StructuredJsonViewMode) => void
}) {
  const { Button, cn } = host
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
  host,
  onToggle,
}: {
  readonly isExpanded: boolean
  readonly host: UserMessagePreviewHost
  readonly onToggle: () => void
}) {
  const { Button, icons } = host
  const { ChevronDown, ChevronRight } = icons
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
  host,
  bodyClassName,
}: {
  readonly isExpanded: boolean
  readonly mode: StructuredJsonViewMode
  readonly value: object
  readonly serialized: string
  readonly previewText: string
  readonly host: UserMessagePreviewHost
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
      <UserMessageJsonTree
        value={value}
        host={host}
        {...(bodyClassName ? { className: bodyClassName } : {})}
      />
    )
  }
  const { StructuredPayload, cn } = host
  return (
    <StructuredPayload
      value={value}
      serialized={serialized}
      ariaLabel="Formatted JSON"
      className={cn('max-h-80 rounded-none border-0', bodyClassName)}
    />
  )
}

/** Collapsible Tree + Source JSON card rendered inside the lazy user-message preview chunk. */
export function UserMessageJsonCard({
  value,
  serialized,
  summary,
  host,
  alwaysExpanded = false,
  className,
  bodyClassName,
}: {
  readonly value: object
  readonly serialized: string
  readonly summary: StructuredJsonSummary
  readonly host: UserMessagePreviewHost
  readonly alwaysExpanded?: boolean
  readonly className?: string
  readonly bodyClassName?: string
}) {
  const [expanded, setExpanded] = useState(alwaysExpanded || summary.defaultExpanded)
  const [mode, setMode] = useState<StructuredJsonViewMode>(summary.defaultMode)
  const [copied, setCopied] = useState(false)
  const isExpanded = alwaysExpanded || expanded
  const { Button, cn, icons } = host
  const { Check, Copy } = icons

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
          {isExpanded ? <ModeButtons mode={mode} host={host} onChange={setMode} /> : null}
          <Button
            variant="ghost"
            size="none"
            radius="sm"
            aria-label="Copy formatted JSON"
            onClick={handleCopy}
            className="px-1.5 py-0.5 text-2xs text-text-tertiary"
          >
            {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
          </Button>
          {alwaysExpanded ? null : (
            <ExpandToggleButton
              isExpanded={isExpanded}
              host={host}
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
        host={host}
        {...(bodyClassName ? { bodyClassName } : {})}
      />
    </div>
  )
}
