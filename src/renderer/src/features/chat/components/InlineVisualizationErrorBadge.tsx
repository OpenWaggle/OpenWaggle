import { AlertTriangle } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import type { InlineVisualizationFrameErrorLog } from './inline-visualization-frame-controls'

const KIND_LABELS = {
  'script-error': 'Script error',
  'unhandled-rejection': 'Unhandled rejection',
  'load-failed': 'Failed to load',
  'request-refused': 'Request refused',
} as const

function errorCountLabel(count: number) {
  return count === 1 ? '1 error' : `${String(count)} errors`
}

/**
 * Shows that a visualization reported errors while it kept running (ADR 0111): the count and the
 * latest message, in OpenWaggle's own UI under the frame, and the messages themselves on click.
 * The visualization is never replaced for an error, and nothing here starts a Run.
 */
export function InlineVisualizationErrorBadge({
  log,
}: {
  readonly log: InlineVisualizationFrameErrorLog
}) {
  const [open, setOpen] = useState(false)
  const latest = log.errors.at(-1)?.error
  if (log.count === 0 || !latest) return null
  return (
    <div data-visualization-errors className="border-t border-border bg-bg-secondary text-xs">
      <Button
        variant="unstyled"
        type="button"
        aria-expanded={open}
        aria-label={`${errorCountLabel(log.count)}. Latest: ${latest.message}`}
        className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-text-secondary hover:bg-bg-hover"
        onClick={() => {
          setOpen((current) => !current)
        }}
      >
        <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0 text-error-text" />
        <span className="shrink-0 font-medium text-error-text">{errorCountLabel(log.count)}</span>
        <span className="min-w-0 truncate">{latest.message}</span>
      </Button>
      {open ? (
        <ul
          aria-label="Visualization errors"
          className="max-h-48 divide-y divide-border overflow-auto border-t border-border"
        >
          {log.errors.map(({ id, error }) => (
            <li key={id} className="px-3 py-2 text-text-secondary">
              <div className="text-text-tertiary">
                {KIND_LABELS[error.kind]}
                {error.phase === 'interaction' ? ' · while in use' : ' · while loading'}
                {error.line === undefined
                  ? ''
                  : ` · line ${String(error.line)}${error.column === undefined ? '' : `:${String(error.column)}`}`}
              </div>
              <div className="break-words font-mono text-text-primary">{error.message}</div>
              {error.url ? (
                <div className="break-all font-mono text-text-tertiary">{error.url}</div>
              ) : null}
            </li>
          ))}
          {log.count > log.errors.length ? (
            <li className="px-3 py-2 text-text-tertiary">
              {String(log.count - log.errors.length)} more, repeated or not kept.
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  )
}
