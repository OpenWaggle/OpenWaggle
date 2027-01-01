import type {
  RepositoryOwner,
  RepositoryPublishHostOption,
  RepositoryPublishVisibility,
} from '@shared/types/repository-publish'
import { Eye, GitBranch, Lock, RefreshCw } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { Select } from '@/shared/ui/Select'
import { Textarea } from '@/shared/ui/Textarea'
import { TextInput } from '@/shared/ui/TextInput'
import {
  publishHostOptionKey,
  publishOwnerOptionKey,
  type PublishRepositoryState,
} from '../hooks/usePublishRepository'

const DESCRIPTION_ROWS = 2

const VISIBILITY_OPTIONS: readonly {
  readonly value: RepositoryPublishVisibility
  readonly label: string
}[] = [
  { value: 'private', label: 'Private' },
  { value: 'public', label: 'Public' },
]

function formatOwnerOption(owner: RepositoryOwner) {
  if (owner.kind === 'personal') return `${owner.label} (Personal)`
  if (owner.kind === 'group') return `${owner.label} (Group)`
  return `${owner.label} (Organization)`
}

function PublishTargetFields({
  state,
  hosts,
  selectedHost,
}: {
  readonly state: PublishRepositoryState
  readonly hosts: readonly RepositoryPublishHostOption[]
  readonly selectedHost: RepositoryPublishHostOption
}) {
  const hostId = useId()
  const ownerId = useId()
  const nameId = useId()
  const providerLabel = selectedHost.providerLabel

  return (
    <>
      <div className="space-y-1">
        <label htmlFor={hostId} className="block text-xs font-medium text-text-secondary">
          Host
        </label>
        {hosts.length > 1 ? (
          <Select
            id={hostId}
            selectSize="sm"
            value={state.selectedHostKey}
            disabled={state.submitting}
            onChange={(event) => state.selectHost(event.target.value)}
            className="w-full text-xs text-text-primary"
          >
            {hosts.map((option) => (
              <option key={publishHostOptionKey(option)} value={publishHostOptionKey(option)}>
                {option.providerLabel} ({option.host})
              </option>
            ))}
          </Select>
        ) : (
          <div
            id={hostId}
            className="flex h-8 items-center justify-between rounded-lg border border-border bg-bg-tertiary px-2.5 text-xs"
          >
            <span className="font-medium text-text-primary">{providerLabel}</span>
            <span className="font-mono text-text-secondary">{selectedHost.host}</span>
          </div>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor={ownerId} className="block text-xs font-medium text-text-secondary">
          Owner
        </label>
        {selectedHost.ownersError ? (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-md border border-error/40 bg-bg-tertiary px-3 py-2 text-xs text-error-text"
          >
            <span>{selectedHost.ownersError}</span>
            <Button
              variant="secondary"
              size="xs"
              className="shrink-0"
              leftIcon={<RefreshCw className="size-3" aria-hidden="true" />}
              onClick={state.retryInspect}
            >
              Retry
            </Button>
          </div>
        ) : (
          <Select
            id={ownerId}
            selectSize="sm"
            value={state.selectedOwnerKey}
            disabled={state.submitting || selectedHost.owners.length === 0}
            onChange={(event) => state.selectOwner(event.target.value)}
            className="w-full text-xs text-text-primary"
          >
            {selectedHost.owners.map((owner) => (
              <option key={publishOwnerOptionKey(owner)} value={publishOwnerOptionKey(owner)}>
                {formatOwnerOption(owner)}
              </option>
            ))}
          </Select>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor={nameId} className="block text-xs font-medium text-text-secondary">
          Repository name
        </label>
        <TextInput
          id={nameId}
          inputSize="sm"
          monospace
          value={state.name}
          placeholder="my-project"
          disabled={state.submitting}
          aria-invalid={state.nameError !== null}
          onChange={(event) => state.updateName(event.target.value)}
        />
        {state.nameError ? (
          <p role="alert" className="text-xs text-error-text">
            {state.nameError}
          </p>
        ) : null}
      </div>
    </>
  )
}

function PublishOptionsFields({
  state,
  selectedHost,
  branch,
}: {
  readonly state: PublishRepositoryState
  readonly selectedHost: RepositoryPublishHostOption
  readonly branch: string
}) {
  const visibilityNoteId = useId()
  const descriptionId = useId()
  const trimmedName = state.name.trim() || 'repository'
  const ownerPrefix = state.selectedOwner?.login ?? 'account'

  return (
    <>
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-text-secondary">Visibility</span>
        <SegmentedRadioGroup
          label="Repository visibility"
          options={VISIBILITY_OPTIONS}
          value={state.visibility}
          pending={state.submitting}
          fullWidth
          describedBy={visibilityNoteId}
          onSelect={state.updateVisibility}
        />
        <p
          id={visibilityNoteId}
          className={
            state.visibility === 'public'
              ? 'flex items-start gap-1.5 text-xs text-warning'
              : 'flex items-start gap-1.5 text-xs text-text-tertiary'
          }
        >
          {state.visibility === 'public' ? (
            <Eye className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {state.visibility === 'public'
              ? `Anyone on ${selectedHost.host} will be able to view and clone this repository.`
              : 'Only you and people you invite will be able to access this repository.'}
          </span>
        </p>
      </div>

      <div className="space-y-1">
        <label htmlFor={descriptionId} className="block text-xs font-medium text-text-secondary">
          Description <span className="font-normal text-text-muted">(optional)</span>
        </label>
        <Textarea
          id={descriptionId}
          rows={DESCRIPTION_ROWS}
          resize="none"
          value={state.description}
          placeholder="Short description of this repository"
          disabled={state.submitting}
          className="text-xs"
          onChange={(event) => state.updateDescription(event.target.value)}
        />
      </div>

      <div className="rounded-md border border-border bg-bg-tertiary px-3 py-2 text-xs text-text-secondary">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span>Will create</span>
          <span className="font-mono text-text-primary">
            {ownerPrefix}/{trimmedName}
          </span>
          <span>as</span>
          <span className="font-medium text-text-primary">{state.visibility}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-text-tertiary">
          <span>
            Remote: <span className="font-mono text-text-secondary">{selectedHost.remoteName}</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <GitBranch className="size-3" aria-hidden="true" />
            <span>Push branch:</span>
            <span className="font-mono text-text-secondary">{branch}</span>
          </span>
        </div>
      </div>
    </>
  )
}

export function PublishFormFields({
  state,
  hosts,
  selectedHost,
  branch,
}: {
  readonly state: PublishRepositoryState
  readonly hosts: readonly RepositoryPublishHostOption[]
  readonly selectedHost: RepositoryPublishHostOption
  readonly branch: string
}) {
  return (
    <div className="space-y-3">
      <PublishTargetFields state={state} hosts={hosts} selectedHost={selectedHost} />
      <PublishOptionsFields state={state} selectedHost={selectedHost} branch={branch} />
    </div>
  )
}
