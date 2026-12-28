import { PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH } from '@shared/constants/parallel-waggle'
import type { LineupModel, ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { Archive, CircleCheck, GitBranch, Pencil } from 'lucide-react'
import { useState } from 'react'
import { attemptsLabel } from '@/shared/lib/attempts-label'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import { attemptsOf, finishedAttemptCount, workspaceLabel } from '../lib/parallel-waggle-groups'
import { AddModelPopover } from './AddModelPopover'

/** The Overview's click-to-rename title, its meta line and its header actions. */
export function OverviewHeader({
  group,
  busy,
  onAddModel,
  onRename,
  onArchive,
}: {
  readonly group: ParallelWaggleGroupSummary
  readonly busy: boolean
  readonly onAddModel: (selection: LineupModel) => Promise<boolean>
  readonly onRename: (title: string) => void
  readonly onArchive: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState(group.title)
  const attempts = attemptsOf(group).length
  const variantCount = group.variants?.length ?? 0
  const multiVariant = variantCount > 1

  function commitRename() {
    setEditing(false)
    const trimmed = draftTitle.trim()
    if (trimmed.length > 0 && trimmed !== group.title) onRename(trimmed)
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        {editing ? (
          <TextInput
            aria-label="Group title"
            inputSize="sm"
            autoFocus
            maxLength={PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH}
            className="max-w-lg text-base font-semibold"
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitRename()
                return
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                setDraftTitle(group.title)
                setEditing(false)
              }
            }}
          />
        ) : (
          <h2 className="m-0 text-lg font-semibold tracking-tight text-text-primary">
            <Button
              variant="unstyled"
              disabled={busy}
              aria-label={`Rename ${group.title}`}
              title="Click to rename"
              className="group inline-flex max-w-full items-center gap-1.5 rounded-md text-left transition-colors hover:text-accent"
              onClick={() => {
                setDraftTitle(group.title)
                setEditing(true)
              }}
            >
              <span className="line-clamp-2">{group.title}</span>
              <Pencil
                aria-hidden="true"
                className="size-3.5 flex-none text-text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
              />
            </Button>
          </h2>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-tertiary">
          <span>{attemptsLabel(attempts)}</span>
          {multiVariant ? <span>{`${String(variantCount)} prompts`}</span> : null}
          <span className="inline-flex items-center gap-1.5">
            <GitBranch aria-hidden="true" className="size-3" />
            {workspaceLabel(group.workspace)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CircleCheck aria-hidden="true" className="size-3" />
            {`${String(finishedAttemptCount(group))} finished`}
          </span>
        </div>
      </div>
      <div className="flex flex-none items-center gap-1.5">
        {multiVariant ? null : <AddModelPopover disabled={busy} onAdd={onAddModel} />}
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          leftIcon={<Archive aria-hidden="true" className="size-3.5" />}
          aria-description="Archives every session in this group."
          onClick={onArchive}
        >
          Archive
        </Button>
      </div>
    </div>
  )
}
