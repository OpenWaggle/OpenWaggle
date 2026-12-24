import { LIVE_PULL_REQUEST_TOOL_BACKEND } from '../adapters/pi/pull-request-tools/pull-request-tools-extension'
import { createLogger } from '../logger'
import type {
  ChangeRequestPageBackend,
  ChangeRequestPageHost,
  ChangeRequestProjectRepository,
} from '../services/source-control/change-request-page-backend'
import { createLiveSourceControlResolutionDeps } from '../services/source-control/live-resolution-deps'
import { resolveSourceControlRemote } from '../services/source-control/source-control-remote-resolution'
import { listSourceControlHosts } from '../services/source-control/source-control-hosts-list'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { resolutionPreferences } from '../services/source-control/source-control-settings-access'

/*
 * The Host's side of the Pull requests page's reads (issue #702): the hosts OpenWaggle knows and
 * the repositories of the person's projects, which the page's reads in the pull request tools'
 * module cannot import. Both are read offline.
 */

const logger = createLogger('change-request-page')

/** How long a project's resolved repository is reused; a remote rarely changes. */
const PROJECT_REPOSITORY_TTL_MS = 5 * 60_000
/** Projects resolved at once: each reads the checkout's Git config. */
const PROJECT_RESOLUTION_CONCURRENCY = 4

type ProjectPaths = () => Promise<readonly string[]>

let projectPaths: ProjectPaths | null = null

/** The Session Host lists its projects' paths; a process without it lists none. */
export function installChangeRequestProjectPaths(next: ProjectPaths) {
  projectPaths = next
  return () => {
    if (projectPaths === next) projectPaths = null
  }
}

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

const resolved = new Map<
  string,
  { readonly at: number; readonly value: ChangeRequestProjectRepository | null }
>()

async function projectRepository(projectPath: string) {
  const cached = resolved.get(projectPath)
  if (cached && Date.now() - cached.at < PROJECT_REPOSITORY_TTL_MS) return cached.value
  const resolution = await resolveSourceControlRemote(
    { workingPath: projectPath, projectPath, probeRemote: false },
    createLiveSourceControlResolutionDeps(resolutionPreferences(sourceControlSettingsAccess())),
  ).catch((error: unknown) => {
    logger.warn("Could not read a project's remote", { cause: String(error) })
    return null
  })
  const value: ChangeRequestProjectRepository | null =
    resolution?.kind === 'resolved' ? { projectPath, repository: resolution.repository } : null
  resolved.set(projectPath, { at: Date.now(), value })
  return value
}

async function liveProjects() {
  const paths = (await projectPaths?.()) ?? []
  const found: ChangeRequestProjectRepository[] = []
  for (let start = 0; start < paths.length; start += PROJECT_RESOLUTION_CONCURRENCY) {
    const batch = paths.slice(start, start + PROJECT_RESOLUTION_CONCURRENCY)
    for (const entry of await Promise.all(batch.map(projectRepository))) {
      if (entry !== null) found.push(entry)
    }
  }
  return found
}

/** The live backend of the page's reads and writes. */
export const LIVE_CHANGE_REQUEST_PAGE_BACKEND: ChangeRequestPageBackend = {
  service: LIVE_PULL_REQUEST_TOOL_BACKEND.service,
  access: LIVE_PULL_REQUEST_TOOL_BACKEND.access,
  hosts: liveHosts,
  projects: liveProjects,
}
