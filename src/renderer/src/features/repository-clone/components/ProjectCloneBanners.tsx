import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { useNavigate } from '@tanstack/react-router'
import { AlertTriangle, CheckCircle2, FolderOpen, LoaderCircle, RotateCw, X } from 'lucide-react'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { cn } from '@/shared/lib/cn'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import { releaseCloningDraft, useReleaseEndedCloneDrafts } from '../hooks/use-release-cloning-draft'
import {
  findProjectClone,
  isBackgroundCloneRunning,
  useProjectCloneStore,
} from '../state/project-clone-store'

const MAX_PERCENT = 100

function progressSubtitle(clone: BackgroundRepositoryCloneSnapshot) {
  if (clone.phase === 'done') return 'Ready to open'
  if (clone.phase === 'cancelled') return 'Clone cancelled'
  if (clone.phase === 'failed') return clone.error ?? 'Clone failed'
  if (clone.stalled) return `${clone.message} (waiting for remote…)`
  return clone.message
}

function useCloneBannerActions() {
  const navigate = useNavigate()
  const showToast = useUIStore((state) => state.showToast)
  const cancelClone = useProjectCloneStore((state) => state.cancelClone)
  const retryClone = useProjectCloneStore((state) => state.retryClone)
  const dismissClone = useProjectCloneStore((state) => state.dismissClone)

  async function openCloneProject(clone: BackgroundRepositoryCloneSnapshot) {
    const targetPath = clone.projectPath ?? clone.destinationPath
    if (clone.phase === 'done') {
      try {
        await usePreferencesStore.getState().setProjectPath(targetPath)
      } catch (cause) {
        showToast(ipcFailureMessage(cause, 'Could not open cloned project.'), 'error')
        return
      }
    }
    useChatStore.getState().startDraftSession(targetPath)
    void navigate({ to: '/' })
    // Opening a finished clone is the banner's last job: it stays otherwise, even when the
    // project was already the selected one and nothing visibly changed.
    if (clone.phase === 'done') void dismissClone(clone.cloneId).catch(() => undefined)
  }

  function handleCancel(cloneId: string) {
    void cancelClone(cloneId).catch((cause: unknown) => {
      showToast(ipcFailureMessage(cause, 'Could not cancel repository clone.'), 'error')
    })
  }

  function handleRetry(cloneId: string) {
    void retryClone(cloneId)
      .then((result) => {
        if (!result.ok) showToast(result.message, 'error')
      })
      .catch((cause: unknown) => {
        showToast(ipcFailureMessage(cause, 'Could not retry repository clone.'), 'error')
      })
  }

  function handleDismiss(clone: BackgroundRepositoryCloneSnapshot) {
    releaseCloningDraft(clone.destinationPath)
    void dismissClone(clone.cloneId).catch(() => undefined)
  }

  return { openCloneProject, handleCancel, handleRetry, handleDismiss }
}

/** A failure is a warning; a cancel the person asked for is neutral, not an error. */
function CloneEndedIcon({ failed }: { readonly failed: boolean }) {
  return failed ? (
    <AlertTriangle className="size-3.5 shrink-0 text-error-text" aria-hidden="true" />
  ) : (
    <X className="size-3.5 shrink-0 text-text-tertiary" aria-hidden="true" />
  )
}

function CloneCardProgressBar({ clone }: { readonly clone: BackgroundRepositoryCloneSnapshot }) {
  const determinate = clone.percent !== null
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={MAX_PERCENT}
      aria-valuenow={clone.percent ?? undefined}
      aria-label={`Cloning ${clone.displayName}`}
      className="h-1 w-full overflow-hidden rounded-full bg-bg"
    >
      <div
        className={cn(
          'h-full rounded-full bg-accent-fill transition-all',
          !determinate && 'w-1/3 animate-pulse',
        )}
        style={determinate ? { width: `${String(clone.percent)}%` } : undefined}
      />
    </div>
  )
}

function SidebarCloneCard({
  clone,
  actions,
}: {
  readonly clone: BackgroundRepositoryCloneSnapshot
  readonly actions: ReturnType<typeof useCloneBannerActions>
}) {
  const running = isBackgroundCloneRunning(clone.phase)
  const done = clone.phase === 'done'
  const failed = clone.phase === 'failed'

  return (
    <div
      data-qa="sidebar-clone-banner"
      className={cn(
        'space-y-1.5 rounded-lg border px-2.5 py-2 text-xs',
        failed ? 'border-error/40 bg-bg-tertiary' : 'border-border bg-bg-secondary',
      )}
    >
      <div className="flex items-start justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {running ? (
            <LoaderCircle
              className="size-3.5 shrink-0 animate-spin text-accent"
              aria-hidden="true"
            />
          ) : done ? (
            <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden="true" />
          ) : (
            <CloneEndedIcon failed={failed} />
          )}
          <span className="truncate font-mono font-medium text-text-primary">
            {clone.displayName}
          </span>
        </div>
        {!running ? (
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label={`Dismiss ${clone.displayName} clone status`}
            className="size-5 shrink-0 text-text-tertiary hover:text-text-primary"
            onClick={() => actions.handleDismiss(clone)}
          >
            <X className="size-3" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      <p className="truncate text-xs text-text-secondary" title={progressSubtitle(clone)}>
        {progressSubtitle(clone)}
      </p>

      {running ? <CloneCardProgressBar clone={clone} /> : null}

      <div className="flex items-center justify-end gap-1.5 pt-0.5">
        {running ? (
          <>
            <Button
              variant="ghost"
              size="xs"
              type="button"
              onClick={() => void actions.openCloneProject(clone)}
            >
              Open
            </Button>
            <Button
              variant="ghost"
              size="xs"
              type="button"
              onClick={() => actions.handleCancel(clone.cloneId)}
            >
              Cancel
            </Button>
          </>
        ) : done ? (
          <Button
            variant="secondary"
            size="xs"
            type="button"
            leftIcon={<FolderOpen className="size-3" aria-hidden="true" />}
            onClick={() => void actions.openCloneProject(clone)}
          >
            Open project
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="xs"
            type="button"
            leftIcon={<RotateCw className="size-3" aria-hidden="true" />}
            onClick={() => actions.handleRetry(clone.cloneId)}
          >
            Try again
          </Button>
        )}
      </div>
    </div>
  )
}

/** Sidebar banner showing active, completed, failed, or cancelled background repository clones. */
export function SidebarCloneBanner() {
  useReleaseEndedCloneDrafts()
  const clones = useProjectCloneStore((state) => state.clones)
  const actions = useCloneBannerActions()
  if (clones.length === 0) return null
  return (
    <div className="space-y-1.5 border-t border-border px-2.5 py-2">
      {clones.map((clone) => (
        <SidebarCloneCard key={clone.cloneId} clone={clone} actions={actions} />
      ))}
    </div>
  )
}

/**
 * Composer-docked banner shown when the open draft/project is currently cloning (or failed/cancelled),
 * explaining why sending waits until cloning finishes and offering Cancel / Try again / Dismiss.
 */
export function ComposerCloneBanner({ projectPath }: { readonly projectPath: string | null }) {
  useReleaseEndedCloneDrafts()
  const clone = useProjectCloneStore((state) => findProjectClone(state.clones, projectPath))
  const actions = useCloneBannerActions()
  if (clone === null || clone.phase === 'done') return null

  const running = isBackgroundCloneRunning(clone.phase)
  const failed = clone.phase === 'failed'

  return (
    <div
      data-qa="composer-clone-banner"
      role={failed ? 'alert' : 'status'}
      className={cn(
        'mb-2 space-y-2 rounded-lg border px-3 py-2.5 text-xs',
        failed ? 'border-error/40 bg-bg-tertiary' : 'border-border bg-bg-secondary',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {running ? (
            <LoaderCircle
              className="size-3.5 shrink-0 animate-spin text-accent"
              aria-hidden="true"
            />
          ) : (
            <CloneEndedIcon failed={failed} />
          )}
          <span className="truncate font-medium text-text-primary">
            {running
              ? `Cloning ${clone.displayName}`
              : failed
                ? `Failed to clone ${clone.displayName}`
                : `Cancelled cloning ${clone.displayName}`}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {running ? (
            <Button
              variant="secondary"
              size="xs"
              type="button"
              onClick={() => actions.handleCancel(clone.cloneId)}
            >
              Cancel
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                size="xs"
                type="button"
                leftIcon={<RotateCw className="size-3" aria-hidden="true" />}
                onClick={() => actions.handleRetry(clone.cloneId)}
              >
                Try again
              </Button>
              <Button
                variant="ghost"
                size="xs"
                type="button"
                onClick={() => actions.handleDismiss(clone)}
              >
                Dismiss
              </Button>
            </>
          )}
        </div>
      </div>

      <p className="text-text-secondary">
        {running
          ? `${progressSubtitle(clone)} · Sending unlocks automatically once the clone finishes.`
          : progressSubtitle(clone)}
      </p>

      {running ? <CloneCardProgressBar clone={clone} /> : null}
    </div>
  )
}
