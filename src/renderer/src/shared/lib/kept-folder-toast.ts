import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
/** The persistent toast that names a kept folder, as the shell's toast store takes it. */
interface KeptFolderToast {
  readonly message: string
  readonly variant: 'error'
  readonly persistent: true
  readonly literalPaths: true
  readonly action: { readonly label: string; readonly onClick: () => void }
}

export interface KeptFolderToasts {
  readonly showToast: (message: string) => void
  /** A toast that stays until dismissed, with one action. */
  readonly showPersistentToast: (data: KeptFolderToast) => void
}

/**
 * Says where a folder a deletion left on disk is, until dismissed, with a way to find it: a Chat
 * folder the Trash refused (ADR 0076), or a worktree whose project folder is gone (#634).
 */
export function announceKeptFolder(
  toasts: KeptFolderToasts,
  message: string | null,
  folderPath: string | undefined,
) {
  if (message === null || folderPath === undefined) return
  toasts.showPersistentToast({
    message,
    variant: 'error',
    persistent: true,
    // Its path is the folder's, in full, even when it is the open Session's worktree.
    literalPaths: true,
    action: {
      label: 'Reveal in Finder',
      onClick: () => {
        api.revealPath(folderPath).catch((error: unknown) => {
          toasts.showToast(`Failed to reveal the folder: ${ipcErrorMessage(error)}`)
        })
      },
    },
  })
}
