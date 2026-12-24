import { GitBranch } from 'lucide-react'
import { useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { SessionForkTarget } from '../lib/session-fork-targets'

interface SessionForkSelectorProps {
  readonly open: boolean
  readonly targets: readonly SessionForkTarget[]
  readonly onSelect: (target: SessionForkTarget) => void
  readonly onClose: () => void
}

const PREVIEW_LIMIT = 180

function previewText(text: string) {
  return text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT).trim()}...` : text
}

export function SessionForkSelector({
  open,
  targets,
  onSelect,
  onClose,
}: SessionForkSelectorProps) {
  useEscapeHotkey(onClose, { enabled: open })

  if (!open) {
    return null
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-bg/45 p-4">
      <section className="w-full max-w-130 rounded-xl border border-border-light bg-bg-secondary p-4 shadow-2xl">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-fill/10 text-accent">
            <GitBranch className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-text-primary">Fork to new session</h3>
            <p className="mt-1 text-xs text-text-tertiary">
              Select a previous user message. The new session starts before it and prefills the
              composer with that text.
            </p>
          </div>
        </div>

        <div className="mt-4 max-h-90 overflow-y-auto rounded-lg border border-border bg-bg">
          {targets.length === 0 ? (
            <div className="px-3 py-6 text-center text-sm text-text-tertiary">
              No user messages are available to fork.
            </div>
          ) : (
            targets.map((target, index) => (
              <Button
                variant="unstyled"
                key={String(target.entryId)}
                type="button"
                aria-label={`Message ${String(targets.length - index)}: ${previewText(target.text)}`}
                onClick={() => onSelect(target)}
                className={cn(
                  'flex w-full items-start gap-3 border-b border-border px-3 py-2.5 text-left transition-colors last:border-b-0',
                  'hover:bg-bg-hover focus:bg-bg-hover focus:outline-none',
                )}
              >
                {/* Repeated prompts, such as "continue", read the same; their place tells them apart. */}
                <span className="mt-0.5 w-5 shrink-0 text-right text-xs tabular-nums text-text-muted">
                  {targets.length - index}
                </span>
                <span className="line-clamp-3 min-w-0 flex-1 text-xs leading-5 text-text-secondary">
                  {previewText(target.text)}
                </span>
              </Button>
            ))
          )}
        </div>

        <div className="mt-4 flex justify-end">
          <Button
            variant="unstyled"
            type="button"
            onClick={onClose}
            className="h-8 rounded-md border border-border px-3 text-xs text-text-secondary transition-colors hover:bg-bg-hover"
          >
            Cancel
          </Button>
        </div>
      </section>
    </div>
  )
}
