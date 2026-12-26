import type {
  SourceControlFailure,
  SourceControlProviderId,
  SourceControlRepositoryIdentity,
} from '@shared/types/git'
import type {
  SourceControlCliProviderId,
  SourceControlProvider,
} from '../../ports/source-control-provider'
import { lazyModule } from '../../utils/lazy-module'
import type { SourceControlProviderOptions } from './gh-cli-adapter'
import {
  GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
  loadGithubChangeRequests,
} from './github-change-requests/github-change-requests-module'

export type { SourceControlProviderOptions }

const UNAVAILABLE: SourceControlFailure = {
  ok: false,
  code: 'unknown',
  message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
}

/**
 * The CLI adapter of one repository, built in the change-request module on the first call of one
 * of its methods. Every status read opens a working tree's source control and so builds this
 * object; none of them calls it, so none of them loads the module.
 */
function lazyCliProvider(
  id: SourceControlCliProviderId,
  repository: SourceControlRepositoryIdentity,
  options: SourceControlProviderOptions,
) {
  const adapter = lazyModule(async () => {
    const api = await loadGithubChangeRequests()
    return api.createCliSourceControlProvider(id, repository, options)
  })
  async function forward<T>(
    run: (provider: SourceControlProvider) => Promise<T>,
    unavailable: NoInfer<T>,
  ) {
    let provider: SourceControlProvider
    try {
      provider = await adapter()
    } catch {
      // requireMainLazyModuleFile logs the file it could not load.
      return unavailable
    }
    return run(provider)
  }
  const provider: SourceControlProvider = {
    id,
    authStatus: (projectPath) => forward((cli) => cli.authStatus(projectPath), UNAVAILABLE),
    openChangeRequest: (projectPath, payload) =>
      forward((cli) => cli.openChangeRequest(projectPath, payload), UNAVAILABLE),
    checkoutChangeRequest: (projectPath, reference) =>
      forward((cli) => cli.checkoutChangeRequest(projectPath, reference), UNAVAILABLE),
  }
  return provider
}

/** Select the CLI-backed source control provider adapter for a provider id. */
export function getSourceControlProvider(
  id: SourceControlProviderId | null | undefined,
  repository: SourceControlRepositoryIdentity | null,
  options: SourceControlProviderOptions = {},
) {
  // TanStack Source has no CLI adapter: its driver serves it (ADR 0109).
  if (!id || id === 'tanstack-source' || !repository || repository.provider !== id) return null
  return lazyCliProvider(id, repository, options)
}
