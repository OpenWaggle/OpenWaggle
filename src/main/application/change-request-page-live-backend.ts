import type { PullRequestToolBackend } from '../adapters/pi/pull-request-tools/pull-request-tool-context'
import { createLogger } from '../logger'
import { changeRequestProjectPaths } from '../session-host/change-request-page-sources'
import type {
  ChangeRequestPageBackend,
  ChangeRequestPageHost,
  ChangeRequestProjectRepository,
} from '../services/source-control/change-request-page-backend'
import { createProjectCatalogue } from '../services/source-control/change-request-project-catalogue'
import { createLiveSourceControlResolutionDeps } from '../services/source-control/live-resolution-deps'
import { resolveSourceControlRemote } from '../services/source-control/source-control-remote-resolution'
import { listSourceControlHosts } from '../services/source-control/source-control-hosts-list'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { resolutionPreferences } from '../services/source-control/source-control-settings-access'

/*
 * The Host's side of the Pull requests page's reads (issue #702): the hosts OpenWaggle knows and
 * the repositories of the person's projects, both read offline. It loads with the pull request
 * tools' module; the Session Host installs the project paths (change-request-page-sources.ts).
 */

const logger = createLogger('change-request-page')

/** How long a project's resolved repository is reused; a remote rarely changes. */
const PROJECT_REPOSITORY_TTL_MS = 5 * 60_000
/** Projects resolved at once: each reads the checkout's Git config. */
const PROJECT_RESOLUTION_CONCURRENCY = 4

async function liveHosts() {
  const overview = await listSourceControlHosts(sourceControlSettingsAccess())
  const hosts: ChangeRequestPageHost[] = overview.hosts.flatMap((entry) =>
    entry.provider === null || entry.unsupported
      ? []
      : [{ provider: entry.provider, host: entry.host }],
  )
  // A `GH_TOKEN` alone names no host, and github.com is where most people's requests are.
  if (!hosts.some((entry) => entry.host === 'github.com')) {
    hosts.unshift({ provider: 'github', host: 'github.com' })
  }
  return hosts
}

async function projectRepository(projectPath: string) {
  const resolution = await resolveSourceControlRemote(
    { workingPath: projectPath, projectPath, probeRemote: false },
    createLiveSourceControlResolutionDeps(resolutionPreferences(sourceControlSettingsAccess())),
  ).catch((error: unknown) => {
    logger.warn("Could not read a project's remote", { cause: String(error) })
    return null
  })
  const value: ChangeRequestProjectRepository | null =
    resolution?.kind === 'resolved' ? { projectPath, repository: resolution.repository } : null
  return value
}

/** One catalogue for every window and read: the list, the figure and a detail share it. */
const catalogue = createProjectCatalogue({
  paths: async () => (await changeRequestProjectPaths()?.()) ?? [],
  resolve: projectRepository,
  now: Date.now,
  ttlMs: PROJECT_REPOSITORY_TTL_MS,
  concurrency: PROJECT_RESOLUTION_CONCURRENCY,
})

/** The live backend of the page's reads and writes, over the service the tools use. */
export function liveChangeRequestPageBackend(tools: PullRequestToolBackend) {
  const backend: ChangeRequestPageBackend = {
    service: tools.service,
    access: tools.access,
    hosts: liveHosts,
    projects: catalogue.projects,
    projectOf: catalogue.projectOf,
  }
  return backend
}
