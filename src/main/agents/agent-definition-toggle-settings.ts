import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { runPlatformEffect } from '../platform/platform-services'

/** A project may be opened through a symlink (for example /var -> /private/var on macOS). */
export async function agentDefinitionTogglesForProject(
  togglesByProject: Readonly<Record<string, Readonly<Record<string, boolean>>>>,
  projectPath: string,
) {
  if (Object.keys(togglesByProject).length === 0) return {}
  const canonicalPath = await runPlatformEffect(realPathAsStored(projectPath)).catch(
    () => projectPath,
  )
  return togglesByProject[canonicalPath] ?? togglesByProject[projectPath] ?? {}
}
