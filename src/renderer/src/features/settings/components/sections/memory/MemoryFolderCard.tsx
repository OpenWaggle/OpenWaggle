import type { MemoryNotesScope, MemoryStoreFolderView } from '@shared/types/memory-notes-page'
import { FolderOpen } from 'lucide-react'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { tildifyPath } from '@/shared/lib/tildify-path'
import { Button } from '@/shared/ui/Button'
import { useRefreshMemoryNotes } from './use-memory-notes'

const logger = createRendererLogger('settings/memory')

/**
 * Where Comb keeps the set of notes (#622 decision 21), with Open folder and Change folder…. The
 * Session Host runs on this computer (ADR 0079 stage 1), so its folder opens here; a client of a
 * remote Environment (ADR 0080) shows only the path until Reveal is settled there. The path shows
 * the home directory as `~`; its title and Open folder keep the full path.
 */
export function MemoryFolderCard(props: {
  readonly scope: MemoryNotesScope
  readonly folder: MemoryStoreFolderView | null
}) {
  const setFolder = usePreferencesStore((state) => state.setMemoryCombFolder)
  const refreshNotes = useRefreshMemoryNotes()
  const [error, setError] = useState<string | null>(null)
  const { folder, scope } = props
  if (!folder) return null

  function fail(message: string) {
    return (cause: unknown) => {
      logger.warn(message, { error: String(cause) })
      setError(ipcFailureMessage(cause, message))
    }
  }

  function changeFolder(next: string | null) {
    setError(null)
    void setFolder(scope, next).then(refreshNotes).catch(fail('The folder could not be changed.'))
  }

  function chooseFolder() {
    setError(null)
    void api
      .selectMemoryFolder()
      .then((chosen) => {
        if (chosen !== null) changeFolder(chosen)
      })
      .catch(fail('The folder could not be chosen.'))
  }

  function openFolder() {
    setError(null)
    void api.openPath(folder?.path ?? '').catch(fail('The folder could not be opened.'))
  }

  return (
    <section
      aria-label="Notes folder"
      className="flex flex-col gap-2 rounded-lg border border-border bg-bg px-5 py-3"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-xs font-medium text-text-primary">
            Kept by Comb, the built-in notes store
          </span>
          <code className="truncate font-mono text-xs text-text-tertiary" title={folder.path}>
            {tildifyPath(folder.path)}
          </code>
        </div>
        <Button size="xs" leftIcon={<FolderOpen className="size-3.5" />} onClick={openFolder}>
          Open folder
        </Button>
        <Button size="xs" onClick={chooseFolder}>
          Change folder…
        </Button>
        {folder.chosen ? (
          <Button size="xs" variant="ghost" onClick={() => changeFolder(null)}>
            Use the default folder
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-text-tertiary">
        Changing the folder does not move your notes: the notes already saved stay in the old
        folder, and the agent reads the notes the new one holds.
      </p>
      {error ? (
        <p role="alert" className="text-xs text-error-text">
          {error}
        </p>
      ) : null}
    </section>
  )
}
