import type { KeptChatFolder } from '@shared/types/chat-folder'
import { keptChatFoldersNotice } from '@/features/sessions/lib'
import { api } from '@/shared/lib/ipc'
import type { ToastData } from '@/shell/ui-store'
import { errorMessage } from './sidebar-action-utils'

interface KeptChatFolderToasts {
  readonly showToast: (message: string) => void
  /** A toast that stays until dismissed, with one action. */
  readonly showPersistentToast: (data: ToastData) => void
}

/**
 * A Chat folder the Trash refused stays where it was (ADR 0076): say where, until dismissed, with
 * a way to find it.
 */
export function announceKeptChatFolders(
  toasts: KeptChatFolderToasts,
  kept: readonly KeptChatFolder[],
) {
  const message = keptChatFoldersNotice(kept)
  const [first] = kept
  if (message === null || !first) return
  toasts.showPersistentToast({
    message,
    variant: 'error',
    persistent: true,
    action: {
      label: 'Reveal in Finder',
      onClick: () => {
        api.revealPath(first.path).catch((error: unknown) => {
          toasts.showToast(`Failed to reveal the folder: ${errorMessage(error)}`)
        })
      },
    },
  })
}
