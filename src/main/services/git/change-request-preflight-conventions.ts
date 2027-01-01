import type { SourceControlProviderId } from '@shared/types/git'
import { loadPullRequestTools } from '../../adapters/pi/pull-request-tools/pull-request-tools-extension'

/**
 * The repository's PR/MR templates and writing conventions for the create preflight (#702 story
 * 70). They load from the lazy pull request tools module, so the startup bundle holds none of the
 * discovery code, and a failed load or read answers nothing rather than failing the preflight.
 */
export async function discoverLocalChangeRequestConventions(
  projectPath: string,
  provider: SourceControlProviderId | null,
) {
  const tools = await loadPullRequestTools().catch(() => null)
  if (tools === null) return null
  return tools.discoverChangeRequestTemplatesAndConventions(projectPath, provider).catch(() => null)
}

/** The preflight's additive template and convention fields: a result without any leaves them out. */
export function conventionFields(
  discovered: Awaited<ReturnType<typeof discoverLocalChangeRequestConventions>>,
) {
  return {
    ...(discovered && discovered.templates.length > 0 ? { templates: discovered.templates } : {}),
    ...(discovered?.writingConventions === undefined
      ? {}
      : { writingConventions: discovered.writingConventions }),
  }
}
