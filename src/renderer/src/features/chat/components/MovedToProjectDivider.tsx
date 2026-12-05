import { FolderInput } from 'lucide-react'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'

/**
 * Where a Chat moved to a project, in its transcript (ADR 0076): the messages above it ran in the
 * Chat's own folder, the ones below in the project's.
 */
export function MovedToProjectDivider({ projectPath }: { readonly projectPath: string }) {
  const displayName = usePreferencesStore(
    (state) => state.settings.projectDisplayNames[projectPath],
  )
  const label = `Moved to ${displayName?.trim() || projectName(projectPath)}`
  return (
    <div
      role="separator"
      aria-label={label}
      title={projectPath}
      className="flex items-center gap-2 py-1 text-xs text-text-tertiary"
      data-qa="moved-to-project-divider"
    >
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
        <FolderInput className="size-3.5 shrink-0 text-text-muted" aria-hidden="true" />
        {label}
      </span>
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
    </div>
  )
}
