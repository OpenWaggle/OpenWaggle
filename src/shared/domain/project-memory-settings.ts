import type { ProjectMemorySettings } from '../types/memory'

/**
 * A project's two Memory switches with their defaults filled in (#622 decision 10): "Use my
 * Personal notes here" is on and "Keep notes for this project" is off until the person changes
 * them.
 */
export function projectMemorySettings(
  byProject: Readonly<Record<string, ProjectMemorySettings>>,
  projectPath: string,
) {
  const stored = byProject[projectPath]
  return {
    usePersonalNotes: stored?.usePersonalNotes ?? true,
    keepProjectNotes: stored?.keepProjectNotes ?? false,
  }
}
