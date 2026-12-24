import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'

/**
 * The projects the Project filter offers, with their own names: those of the loaded rows, then the
 * recent ones. It reads no Session list, so the page's chunk shares no Session state with the
 * first load (each module it shares splits a chunk, `scripts/vite/renderer-chunk-groups.ts`).
 */
export function useProjects(rowProjects: readonly string[] = []) {
  const recent = usePreferencesStore((state) => state.settings.recentProjects)
  const names = usePreferencesStore((state) => state.settings.projectDisplayNames)
  const paths = [...new Set([...rowProjects, ...recent])]
  const label = (path: string) => names[path] ?? projectName(path)
  return { paths, label }
}
