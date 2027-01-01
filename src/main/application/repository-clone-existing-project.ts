import { listGitRemotes } from '../services/git/primary-remote'
import { isSameCloneLocation, type ParsedCloneUrl } from '../services/git/repository-clone-url'
import {
  parseRemoteLocation,
  type RemoteLocation,
} from '../services/source-control/remote-location'
import { changeRequestProjectPaths } from '../session-host/change-request-page-sources'

/*
 * "Already a project" for a URL the catalogue cannot place (#702 story 67, #811). The project
 * catalogue keeps remote identities only for hosts that have a driver, so a URL on any other host
 * is matched here against the fetch URLs of each project's remotes (`listGitRemotes`, the read the
 * catalogue uses: `insteadOf` applied, every remote, `origin` first). The bounds:
 *   - a project's remotes are read once and kept for five minutes (the catalogue's TTL), shared by
 *     every inspection and every URL, so editing the URL or the folder name runs no Git at all
 *     once they are known. An empty read, which is also what a failed one looks like (an
 *     unmounted drive, a repository Git refuses), is kept 15 s only. Only each remote's host, owner
 *     and repository are kept, never the URL Git printed, which may carry a user name or a token;
 *   - a project that leaves the catalogue's path list is forgotten, a project that joins it is
 *     read on its first inspection, and a clone that registers one forgets the lot;
 *   - at most `MAX_PROJECTS_READ` projects (the first in the Sidebar's order) are ever read, four
 *     at a time. A project beyond that is not matched, and the dialog offers a clone instead.
 */

const REMOTE_READ_CONCURRENCY = 4
const REMOTE_TTL_MS = 5 * 60_000
/** An empty answer may be a failed read (`listGitRemotes` never rejects), so it is not kept as long. */
const EMPTY_TTL_MS = 15_000
export const MAX_PROJECTS_READ = 100

type RemoteIdentity = Pick<RemoteLocation, 'host' | 'owner' | 'repository'>

interface ProjectRemotes {
  readonly expiresAt: number
  /** The read itself, so a call that arrives while it runs shares it instead of starting another. */
  readonly identities: Promise<readonly RemoteIdentity[]>
}

const remotesByProject = new Map<string, ProjectRemotes>()

function remoteIdentitiesOf(projectPath: string, now: number) {
  const known = remotesByProject.get(projectPath)
  if (known !== undefined && now < known.expiresAt) return known.identities
  const none: readonly RemoteIdentity[] = []
  const identities = listGitRemotes(projectPath)
    .then((remotes) =>
      remotes.flatMap((remote) => {
        const location = parseRemoteLocation(remote.url)
        return location === null
          ? none
          : [{ host: location.host, owner: location.owner, repository: location.repository }]
      }),
    )
    // A read that failed is not an answer worth keeping: it counts as no remotes, once.
    .catch(() => {
      remotesByProject.delete(projectPath)
      return none
    })
  remotesByProject.set(projectPath, { expiresAt: now + REMOTE_TTL_MS, identities })
  void identities.then((found) => {
    // An unmounted drive or a repository Git refuses reads as no remotes: look again soon.
    const current = remotesByProject.get(projectPath)
    if (found.length === 0 && current?.identities === identities) {
      remotesByProject.set(projectPath, { expiresAt: now + EMPTY_TTL_MS, identities })
    }
  })
  return identities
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
        const identities = await remoteIdentitiesOf(projectPath, now)
        return identities.some((identity) => isSameCloneLocation(identity, parsedUrl))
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

/** What the Host keeps of each project's remotes, for a test to check that no URL is in it. */
export async function keptProjectRemotes() {
  const entries = await Promise.all(
    [...remotesByProject].map(async ([projectPath, kept]) => ({
      projectPath,
      identities: await kept.identities,
    })),
  )
  return entries
}
