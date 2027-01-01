import { isSameCloneUrlRemote, type ParsedCloneUrl } from '../services/git/repository-clone-url'
import { listGitRemotes } from '../services/git/primary-remote'
import { changeRequestProjectPaths } from '../session-host/change-request-page-sources'

/*
 * "Already a project" for a URL the catalogue cannot place (#702 story 67, #811). The project
 * catalogue keeps remote identities only for hosts that have a driver, so a URL on any other host
 * is matched here against the fetch URLs of each project's remotes (`listGitRemotes`, the read the
 * catalogue uses: `insteadOf` applied, every remote, `origin` first). The bounds:
 *   - a project's remotes are read once and kept for five minutes (the catalogue's TTL), shared by
 *     every inspection and every URL, so editing the URL or the folder name runs no Git at all
 *     once they are known;
 *   - a project that leaves the catalogue's path list is forgotten, a project that joins it is
 *     read on its first inspection, and a clone that registers one forgets the lot;
 *   - at most `MAX_PROJECTS_READ` projects (the first in the Sidebar's order) are ever read, four
 *     at a time. A project beyond that is not matched, and the dialog offers a clone instead.
 */

const REMOTE_READ_CONCURRENCY = 4
const REMOTE_TTL_MS = 5 * 60_000
export const MAX_PROJECTS_READ = 100

interface ProjectRemotes {
  readonly at: number
  /** The read itself, so a call that arrives while it runs shares it instead of starting another. */
  readonly urls: Promise<readonly string[]>
}

const remotesByProject = new Map<string, ProjectRemotes>()

function remoteUrlsOf(projectPath: string, now: number) {
  const known = remotesByProject.get(projectPath)
  if (known !== undefined && now - known.at < REMOTE_TTL_MS) return known.urls
  const none: readonly string[] = []
  const urls = listGitRemotes(projectPath)
    .then((remotes) => remotes.map((remote) => remote.url))
    // A read that failed is not an answer worth keeping: it counts as no remotes, once.
    .catch(() => {
      remotesByProject.delete(projectPath)
      return none
    })
  remotesByProject.set(projectPath, { at: now, urls })
  return urls
}

/** The project, of the first `MAX_PROJECTS_READ` in the Sidebar's order, with a remote naming `parsedUrl`. */
export async function findProjectByRemote(parsedUrl: ParsedCloneUrl, now = Date.now()) {
  const allPaths = (await changeRequestProjectPaths()?.()) ?? []
  const current = new Set(allPaths)
  for (const known of remotesByProject.keys()) {
    if (!current.has(known)) remotesByProject.delete(known)
  }
  const projectPaths = allPaths.slice(0, MAX_PROJECTS_READ)
  for (let start = 0; start < projectPaths.length; start += REMOTE_READ_CONCURRENCY) {
    const batch = projectPaths.slice(start, start + REMOTE_READ_CONCURRENCY)
    const found = await Promise.all(
      batch.map(async (projectPath) => {
        const urls = await remoteUrlsOf(projectPath, now)
        return urls.some((remoteUrl) => isSameCloneUrlRemote(remoteUrl, parsedUrl))
          ? projectPath
          : null
      }),
    )
    const match = found.find((entry) => entry !== null)
    if (match !== undefined) return match
  }
  return null
}

/** Forgets every project's remotes: a clone that registers a project changes the answer. */
export function forgetProjectRemotes() {
  remotesByProject.clear()
}
