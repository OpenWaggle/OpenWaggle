import { useEffect } from 'react'
import { usePreferencesStore } from '@/features/settings/state'

/**
 * Keeps a New session draft's default model label on what the Session Host will apply (ADR 0074).
 * The Host reads the project's `.openwaggle/settings.json` at each Session start, so a `git pull`
 * can change the shared default under an open project: the file is read again whenever a draft is
 * shown and whenever the window regains focus while it is. A shown Session runs on its own model.
 */
export function useSharedDefaultModelRefresh(drafting: boolean) {
  const projectPath = usePreferencesStore((state) => state.settings.projectPath)
  const loadProjectPreferences = usePreferencesStore((state) => state.loadProjectPreferences)
  useEffect(() => {
    if (!drafting || !projectPath) return
    const refresh = () => void loadProjectPreferences(projectPath)
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [drafting, projectPath, loadProjectPreferences])
}
