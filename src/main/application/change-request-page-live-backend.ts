import type { PullRequestToolBackend } from '../adapters/pi/pull-request-tools/pull-request-tool-context'
import { createLogger } from '../logger'
import {
  changeRequestCredentialEpoch,
  changeRequestListCacheDirectory,
  changeRequestProjectPaths,
  registerChangeRequestSnapshotInvalidator,
} from '../session-host/change-request-page-sources'
import { createChangeRequestListSnapshotStore } from '../services/source-control/change-request-list-snapshot-store'
import type {
  ChangeRequestPageBackend,
  ChangeRequestProjectRepository,
  ChangeRequestPageHost,
} from '../services/source-control/change-request-page-backend'
import { createProjectCatalogue } from '../services/source-control/change-request-project-catalogue'
import { createLiveSourceControlResolutionDeps } from '../services/source-control/live-resolution-deps'
import { resolveSourceControlRemotes } from '../services/source-control/source-control-remote-resolution'
import { connectedChangeRequestHosts } from '../services/source-control/source-control-hosts-list'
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

/** The hosts with a credential in use now: none when nothing is connected. */
function liveHosts() {
  return connectedChangeRequestHosts(sourceControlSettingsAccess())
}

async function projectRepositories(projectPath: string) {
  const resolved = await resolveSourceControlRemotes(
    { workingPath: projectPath, projectPath },
    createLiveSourceControlResolutionDeps(resolutionPreferences(sourceControlSettingsAccess())),
  ).catch((error: unknown) => {
    logger.warn("Could not read a project's remotes", { cause: String(error) })
    return []
  })
  const entries: readonly ChangeRequestProjectRepository[] = resolved.map((entry) => ({
    projectPath,
    repository: entry.repository,
    remoteName: entry.remote.name,
  }))
  return entries
}

/** One catalogue for every window and read: the list, the figure and a detail share it. */
const catalogue = createProjectCatalogue({
  paths: async () => (await changeRequestProjectPaths()?.()) ?? [],
  resolve: projectRepositories,
  staleReadFailed: (projectPath, cause) =>
    logger.warn("Could not read a project's remotes again", { projectPath, cause: String(cause) }),
  now: Date.now,
  ttlMs: PROJECT_REPOSITORY_TTL_MS,
  concurrency: PROJECT_RESOLUTION_CONCURRENCY,
})

/**
 * Every remote of every project, `origin` first per project, read offline and kept for a while:
 * the Pull requests page and the Issues page match rows to projects through it, so a project whose
 * `origin` is on TanStack Source still holds its `github` remote's repository.
 */
export function liveProjectRepositories() {
  return catalogue.projects()
}

/** One persisted/in-memory last-known list snapshot store shared across windows and reads. */
const listSnapshot = createChangeRequestListSnapshotStore({
  directory: changeRequestListCacheDirectory,
  credentialEpoch: changeRequestCredentialEpoch,
})
registerChangeRequestSnapshotInvalidator(listSnapshot.invalidate)

/**
 * The live backend of the page's reads and writes, over the service the tools use. `hosts` is the
 * answer the routing already read for this call; without it the backend reads them itself.
 */
export function liveChangeRequestPageBackend(
  tools: PullRequestToolBackend,
  hosts: readonly ChangeRequestPageHost[] | null = null,
) {
  const backend: ChangeRequestPageBackend = {
    service: tools.service,
    access: tools.access,
    hosts: hosts === null ? liveHosts : async () => hosts,
    projects: catalogue.projects,
    projectOf: catalogue.projectOf,
    listSnapshot,
    forgetProject: catalogue.forget,
  }
  return backend
}
