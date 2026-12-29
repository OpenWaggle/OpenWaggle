import { WORKSPACE_KINDS, type WorkspaceKind } from '@shared/types/git'
import { useId } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { createRendererLogger } from '@/shared/lib/logger'
import { Select } from '@/shared/ui/Select'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'

const logger = createRendererLogger('settings/worktrees')

const MODE_LABELS: Record<WorkspaceKind, string> = {
  local: 'Current checkout',
  worktree: 'A new worktree',
}

function isWorkspaceKind(value: string): value is WorkspaceKind {
  return WORKSPACE_KINDS.some((mode) => mode === value)
}

/** Default workspace mode and remote-tip behavior for newly created Session worktrees. */
export function WorktreeCreationCard() {
  const modeId = useId()
  const mode = usePreferencesStore((state) => state.settings.defaultWorkspaceKind)
  const setMode = usePreferencesStore((state) => state.setDefaultWorkspaceKind)
  const startFromOrigin = usePreferencesStore((state) => state.settings.newWorktreesStartFromOrigin)
  const setStartFromOrigin = usePreferencesStore((state) => state.setNewWorktreesStartFromOrigin)
  return (
    <section
      aria-label="Creation and branches"
      className="space-y-3 rounded-lg border border-border bg-bg-card px-4 py-4"
    >
      <h4 className="text-sm font-medium text-text-primary">Creation &amp; branches</h4>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3">
        <div className="flex flex-col gap-0.5">
          <label htmlFor={modeId} className="text-xs font-medium text-text-primary">
            New Sessions run in
          </label>
          <span className="text-xs text-text-tertiary">Default workspace mode for new drafts.</span>
        </div>
        <Select
          id={modeId}
          selectSize="xs"
          value={mode}
          onChange={(event) => {
            /*
             * The Select fires this Settings write with `void`, so a transient Settings IPC failure
             * would otherwise float as an unhandled renderer rejection (Sentry issue OPENWAGGLE-6).
             * The store keeps the previous mode, so the failure is only logged and a retry works.
             */
            if (!isWorkspaceKind(event.target.value)) return
            void setMode(event.target.value).catch((error: unknown) => {
              logger.warn('Failed to change the default Workspace kind', {
                error: String(error),
              })
            })
          }}
        >
          {WORKSPACE_KINDS.map((option) => (
            <option key={option} value={option}>
              {MODE_LABELS[option]}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-xs font-medium text-text-primary">
            Start new worktrees from remote by default
          </span>
          <span className="text-xs leading-5 text-text-tertiary">
            Fetches the base branch&apos;s tracked remote tip before creating the worktree. Falls
            back to the local branch when offline or when no remote branch exists.
          </span>
        </div>
        <ToggleSwitch
          label="Start new worktrees from remote by default"
          checked={startFromOrigin}
          onCheckedChange={(enabled) => {
            void setStartFromOrigin(enabled).catch((error: unknown) => {
              logger.warn('Failed to change the default worktree remote setting', {
                error: String(error),
              })
            })
          }}
        />
      </div>
    </section>
  )
}
