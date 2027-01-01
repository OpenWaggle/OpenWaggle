import type { ChangeRequestTemplate, ChangeRequestWritingConventions } from '@shared/types/git'
import { useEffect, useId, useRef } from 'react'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'

export interface ChangeRequestTemplatePickerModel {
  readonly templates: readonly ChangeRequestTemplate[]
  readonly selectedTemplatePath: string
  readonly pendingTemplateReplaceLabel: string | null
  readonly disabled: boolean
  readonly onSelectTemplate: (path: string) => void
  readonly onConfirmTemplateReplace: () => void
  readonly onCancelTemplateReplace: () => void
}

/**
 * Template menu for a repository with several templates, and the confirmation before a choice
 * replaces text the user typed. Focus starts on Cancel and returns to the menu on cancel
 * (docs/agents/design.md).
 */
export function ChangeRequestTemplatePicker({
  model,
}: {
  readonly model: ChangeRequestTemplatePickerModel
}) {
  const selectId = useId()
  const selectRef = useRef<HTMLSelectElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const pending = model.pendingTemplateReplaceLabel
  useEffect(() => {
    if (pending !== null) cancelRef.current?.focus()
  }, [pending])
  if (model.templates.length <= 1) return null
  return (
    <div className="space-y-2">
      <label htmlFor={selectId} className="block text-sm font-semibold text-text-secondary">
        Template
      </label>
      <Select
        ref={selectRef}
        id={selectId}
        selectSize="sm"
        disabled={model.disabled}
        value={model.selectedTemplatePath}
        onChange={(event) => model.onSelectTemplate(event.target.value)}
        className="h-9 w-full rounded-md border-border bg-bg text-text-primary"
      >
        <option value="">None (blank)</option>
        {model.templates.map((template) => (
          <option key={template.path} value={template.path}>
            {template.name} ({template.path})
          </option>
        ))}
      </Select>
      {pending === null ? null : (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-bg px-3 py-2 text-xs text-text-secondary"
        >
          <span className="min-w-0 flex-1 break-words">
            Replace your description edits with {pending}?
          </span>
          <Button
            ref={cancelRef}
            variant="ghost"
            size="xs"
            onClick={() => {
              model.onCancelTemplateReplace()
              selectRef.current?.focus()
            }}
          >
            Cancel
          </Button>
          <Button variant="subtle" size="xs" onClick={model.onConfirmTemplateReplace}>
            Replace
          </Button>
        </div>
      )}
    </div>
  )
}

/** The repository's title rule, under the Title field, with the file that sets it. */
export function ChangeRequestTitleConventionHint({
  conventions,
}: {
  readonly conventions: ChangeRequestWritingConventions | null
}) {
  if (conventions?.titleStyle !== 'conventional-commits') return null
  return (
    <p className="mt-1.5 text-xs text-text-tertiary">
      Use a Conventional Commit title (e.g. feat(scope): summary).{' '}
      <span className="font-mono">{conventions.titleStyleSource}</span>
    </p>
  )
}

/** The repository's PR writing guidance from CONTRIBUTING.md or AGENTS.md, in a short scroll box. */
export function ChangeRequestWritingGuidance({
  conventions,
}: {
  readonly conventions: ChangeRequestWritingConventions | null
}) {
  if (!conventions || conventions.guidance.length === 0) return null
  return (
    <section
      aria-label="Repository writing conventions"
      className="max-h-24 space-y-1.5 overflow-y-auto rounded-md border border-border bg-bg px-3 py-2 text-xs text-text-tertiary"
    >
      {conventions.guidance.map((note) => (
        <p key={note.source} className="break-words">
          <span className="mr-1.5 font-mono text-text-secondary">{note.source}</span>
          {note.summary}
        </p>
      ))}
    </section>
  )
}
