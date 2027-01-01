import {
  ComposerBranchRow,
  ComposerDock,
  ParallelWorkspaceControl,
} from '@/features/composer/components'
import { useComposerStore } from '@/features/composer/state'
import { SessionContextRow, type SessionContextRowState } from '@/features/git'
import { WorktreePreparationChoice } from '@/features/project-actions'
import { findProjectClone, useProjectCloneStore } from '@/features/repository-clone/state'
import { cn } from '@/shared/lib/cn'
import type { ChatComposerSectionState } from '../model'
import { useChatStore } from '../state/chat-store'
import { ComposerProjectMenu } from './ComposerProjectMenu'

interface ComposerSessionSetupDockProps {
  readonly section: ChatComposerSectionState
  readonly strip: SessionContextRowState
}

/**
 * The launch-only Workspace kind and ref controls docked into the top of the composer. For a
 * Parallel Waggle the Workspace kind is where its Attempts run.
 */
function useDisplayedSetupProjectPath(fallbackProjectPath: string | null) {
  const draftProjectPath = useChatStore((state) =>
    state.activeSessionId === null ? (state.draftSession?.projectPath ?? null) : null,
  )
  const activeDraftClone = useProjectCloneStore((state) =>
    findProjectClone(state.clones, draftProjectPath),
  )
  if (activeDraftClone !== null && activeDraftClone.phase !== 'done') {
    return activeDraftClone.destinationPath
  }
  return fallbackProjectPath
}

export function ComposerSessionSetupDock({ section, strip }: ComposerSessionSetupDockProps) {
  // A Parallel Waggle message runs its Attempts where the person says, not in one checkout.
  const parallel = useComposerStore((state) => state.parallelWaggle)
  const displayedProjectPath = useDisplayedSetupProjectPath(section.projectPath ?? null)
  const worktreeRecovery = strip.sendPlan.kind === 'worktree-missing'
  const visible = section.status === 'ready' && (section.isFirstMessage || worktreeRecovery)

  return (
    <fieldset
      aria-hidden={!visible}
      aria-label="Session setup"
      className={cn(
        'm-0 grid min-w-0 border-0 p-0 transition-[grid-template-rows,opacity,transform] duration-150 ease-out motion-reduce:transition-none',
        visible
          ? 'grid-rows-[1fr] translate-y-0 opacity-100'
          : 'pointer-events-none grid-rows-[0fr] -translate-y-1 opacity-0',
      )}
      inert={!visible}
    >
      <div className={cn('min-h-0', visible ? 'overflow-visible' : 'overflow-hidden')}>
        <ComposerDock className="@container/session-dock w-full min-w-0 px-2 py-1.5 text-sm">
          <div
            className="grid min-w-0 grid-cols-[auto_auto_auto_auto_minmax(0,1fr)] items-center gap-1"
            data-testid="session-setup-dock-row"
          >
            <div className="min-w-0">
              <ComposerProjectMenu
                onOpenProject={section.onOpenProject}
                onSelectProjectPath={section.onSelectProjectPath}
                projectPath={displayedProjectPath}
                recentProjects={section.recentProjects}
              />
            </div>
            {/* A Chat has no checkout or branch to choose (ADR 0076). */}
            {section.projectPath ? (
              <>
                <span aria-hidden="true" className="h-4 w-px bg-border-light" />
                <div className="min-w-0">
                  {parallel ? (
                    <ParallelWorkspaceControl draft={parallel} />
                  ) : (
                    <SessionContextRow strip={strip} />
                  )}
                </div>
                <span aria-hidden="true" className="h-4 w-px bg-border-light" />
                <div className="min-w-0" data-testid="session-setup-branch">
                  <ComposerBranchRow strip={strip} onToast={section.onToast} />
                </div>
              </>
            ) : null}
          </div>
          {visible &&
          !parallel &&
          strip.editable &&
          strip.workspaceKind === 'worktree' &&
          !strip.existingWorkspaceId &&
          section.projectPath ? (
            <WorktreePreparationChoice projectPath={section.projectPath} />
          ) : null}
        </ComposerDock>
      </div>
    </fieldset>
  )
}
