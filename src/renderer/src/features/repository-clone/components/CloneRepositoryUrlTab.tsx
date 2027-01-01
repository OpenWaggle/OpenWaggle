import type { InspectCloneUrlResult } from '@shared/types/repository-clone'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { GitBranch, LoaderCircle } from 'lucide-react'
import { useId } from 'react'
import { TextInput } from '@/shared/ui/TextInput'

interface CloneRepositoryUrlTabProps {
  readonly urlInput: string
  readonly inspection: InspectCloneUrlResult | null
  readonly inspecting: boolean
  readonly disabled: boolean
  readonly onUrlChange: (value: string) => void
}

export function CloneRepositoryUrlTab({
  urlInput,
  inspection,
  inspecting,
  disabled,
  onUrlChange,
}: CloneRepositoryUrlTabProps) {
  const inputId = useId()
  return (
    <div className="space-y-2.5">
      <div className="space-y-1">
        <label htmlFor={inputId} className="block text-xs font-medium text-text-secondary">
          Repository URL (HTTPS or SSH)
        </label>
        <TextInput
          id={inputId}
          inputSize="sm"
          monospace
          value={urlInput}
          disabled={disabled}
          placeholder="https://github.com/owner/repo.git or git@github.com:owner/repo.git"
          onChange={(event) => onUrlChange(event.target.value)}
        />
      </div>

      {inspecting ? (
        <p className="flex items-center gap-1.5 text-xs text-text-tertiary">
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          Checking repository URL…
        </p>
      ) : inspection === null ? (
        <p className="text-xs text-text-tertiary">
          Supports GitHub, GitLab, TanStack Source, and any plain Git HTTPS or SSH remote.
        </p>
      ) : !inspection.ok ? (
        <p role="alert" className="text-xs text-error-text">
          {inspection.reason}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md border border-border bg-bg-tertiary px-3 py-2 text-xs text-text-secondary">
          <GitBranch className="size-3.5 shrink-0 text-text-secondary" aria-hidden="true" />
          <span>
            {inspection.repository !== null
              ? getChangeRequestTerminology(inspection.repository.provider).providerName
              : `Plain Git (${inspection.transport.toUpperCase()})`}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-text-primary">{inspection.host}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-text-primary">{inspection.displayName}</span>
        </div>
      )}
    </div>
  )
}
