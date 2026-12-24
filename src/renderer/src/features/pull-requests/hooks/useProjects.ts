import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'

/** The projects the Sidebar lists: recent ones and those with Sessions, with their own names. */
export function useProjects() {
  const recent = usePreferencesStore((state) => state.settings.recentProjects)
  const names = usePreferencesStore((state) => state.settings.projectDisplayNames)
  const sessions = useSessionStore((state) => state.sessions)
  const paths = [
    ...new Set([...recent, ...sessions.flatMap((session) => session.projectPath ?? [])]),
  ]
  const label = (path: string) => names[path] ?? projectName(path)
  return { paths, label }
}
