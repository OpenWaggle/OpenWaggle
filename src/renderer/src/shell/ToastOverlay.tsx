import { ExternalLink, X } from 'lucide-react'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { cn } from '@/shared/lib/cn'
import { formatDisplayPathsInText } from '@/shared/lib/display-path'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import { FloatingNoticeRegion } from './FloatingNotices'

const logger = createRendererLogger('toast')

/**
 * The toast, inside a status region that stays mounted, so a screen reader hears each toast that
 * appears in it, whichever its variant. The region is no box of its own, so the notices below it
 * in the column do not sit lower for a toast that is not there.
 */
export function ToastOverlay() {
  return (
    <FloatingNoticeRegion>
      <Toast />
    </FloatingNoticeRegion>
  )
}

function Toast() {
  const toastData = useUIStore((s) => s.toastData)
  const clearToast = useUIStore((s) => s.clearToast)
  const projectPath = usePreferencesStore((state) => state.settings.projectPath)
  const worktreePath = useChatStore((state) => state.activeSession?.worktreePath ?? null)

  if (!toastData) {
    return null
  }

  const isSuccess = toastData.variant === 'success'
  const isError = toastData.variant === 'error'
  const displayMessage = toastData.literalPaths
    ? toastData.message
    : formatDisplayPathsInText(toastData.message, [worktreePath, projectPath])

  return (
    <div
      className={cn(
        /*
         * Opaque on purpose. The tints were 8% alpha with no blur, so the panel header under the
         * toast read through it. Each tint now mixes into an opaque ground. Its width is capped in
         * globals.css (`[data-toast]`): 28rem, and inside a narrow window. `FloatingNotices` places it.
         */
        'pointer-events-auto flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm text-text-secondary shadow-xl',
        isSuccess &&
          'border-success/40 bg-[color-mix(in_oklab,var(--color-bg-tertiary)_90%,var(--color-success)_10%)]',
        isError &&
          'border-error/40 bg-[color-mix(in_oklab,var(--color-bg-tertiary)_90%,var(--color-error)_10%)] text-error-text',
        !isSuccess && !isError && 'border-border-light bg-bg-tertiary',
      )}
      data-toast=""
    >
      <span className="min-w-0 break-words">{displayMessage}</span>
      {toastData.action && (
        <Button
          variant="unstyled"
          type="button"
          onClick={() => {
            if (toastData.action?.onClick) {
              toastData.action.onClick()
            }
            if (!toastData.action?.onClick && toastData.action?.url) {
              api.openExternal(toastData.action.url).catch((err: unknown) => {
                logger.warn('Failed to open external URL', { error: String(err) })
              })
            }
            clearToast()
          }}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-accent transition-colors hover:bg-accent-fill/10"
        >
          {toastData.action.label}
          {toastData.action.url && <ExternalLink className="size-3" />}
        </Button>
      )}
      {(toastData.persistent || toastData.dismissible) && (
        <Button
          variant="unstyled"
          type="button"
          onClick={clearToast}
          className="shrink-0 rounded p-0.5 text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
          aria-label="Dismiss"
          title="Dismiss"
        >
          <X className="size-3.5" />
        </Button>
      )}
    </div>
  )
}
