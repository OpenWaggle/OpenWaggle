import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import { api } from '@/shared/lib/ipc'

interface WatchEntry {
  holders: number
  /** The path main watches, which change events name; rejects when the folder cannot be watched. */
  readonly canonical: Promise<string>
}

const entries = new Map<string, WatchEntry>()

/**
 * Watches `root` for changes while anyone holds it, calling `onChange` on each one. Main keeps one
 * watch per window and folder, so the window asks once for every view of a folder and stops only
 * when the last lets go: the Files panel closing must not stop the header's Files button hearing a
 * Chat folder change (ADR 0076).
 */
export function retainWorkspaceFileWatch(
  root: string,
  onChange: (event: WorkspaceFilesChangedEvent) => void,
) {
  let entry = entries.get(root)
  if (!entry) {
    const created: WatchEntry = {
      holders: 0,
      canonical: api.watchWorkspaceFiles(root).then((answer) => {
        /*
         * A watch id is a string; the answer for a gone folder is not. No shared guard: a module
         * that the first load and lazy surfaces both import is one more request before a chat is
         * ready (perf budget renderer.chat-ready.chunks).
         */
        if (typeof answer === 'string') return answer
        // A folder that is gone has nothing to watch, and the Files panel says so from its own
        // listing, so no error here. The next view to show it asks again.
        if (entries.get(root) === created) entries.delete(root)
        return root
      }),
    }
    // A folder that cannot be watched is asked for again by the next view to show it.
    created.canonical.catch(() => {
      if (entries.get(root) === created) entries.delete(root)
    })
    entries.set(root, created)
    entry = created
  }
  const held = entry
  held.holders += 1
  let active = true
  let canonical = root
  held.canonical.then(
    (path) => {
      canonical = path
    },
    () => undefined,
  )
  const unsubscribe = api.onWorkspaceFilesChanged((event) => {
    if (active && event.workingPath === canonical) onChange(event)
  })
  return {
    ready: held.canonical,
    release: () => {
      if (!active) return
      active = false
      unsubscribe()
      held.holders -= 1
      if (held.holders > 0 || entries.get(root) !== held) return
      entries.delete(root)
      void api.unwatchWorkspaceFiles(root).catch(() => undefined)
    },
  }
}
