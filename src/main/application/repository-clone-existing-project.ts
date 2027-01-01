import { runGit } from '../adapters/git/run-git'
import {
  fetchUrlsFromRemoteListing,
  isSameCloneUrlRemote,
  type ParsedCloneUrl,
} from '../services/git/repository-clone-url'
import { changeRequestProjectPaths } from '../session-host/change-request-page-sources'

const REMOTE_SCAN_CONCURRENCY = 4
const SCAN_CACHE_TTL_MS = 15_000
const SCAN_CACHE_LIMIT = 16

interface CachedScan {
  readonly at: number
  /** The scan itself, so a call that arrives while it runs shares it instead of starting another. */
  readonly projectPath: Promise<string | null>
}

/** Scans by normalised URL: editing the folder name re-inspects the same URL many times. */
const scans = new Map<string, CachedScan>()

async function scanProjectRemotes(parsedUrl: ParsedCloneUrl) {
  const projectPaths = (await changeRequestProjectPaths()?.()) ?? []
  for (let start = 0; start < projectPaths.length; start += REMOTE_SCAN_CONCURRENCY) {
    const batch = projectPaths.slice(start, start + REMOTE_SCAN_CONCURRENCY)
    const results = await Promise.all(
      batch.map(async (projectPath) => {
        const remotes = await runGit(projectPath, ['remote', '-v']).catch(() => null)
        if (remotes?.code !== 0) return null
        const urls = fetchUrlsFromRemoteListing(remotes.stdout)
        return urls.some((remoteUrl) => isSameCloneUrlRemote(remoteUrl, parsedUrl))
          ? projectPath
          : null
      }),
    )
    const found = results.find((entry) => entry !== null)
    if (found !== undefined && found !== null) return found
  }
  return null
}

/**
 * The project with a Git remote that names `parsedUrl`'s repository, across every project's
 * remotes (#811). The answer, or the scan still running, is kept for a few seconds per URL, so
 * editing the destination folder does not run `git remote -v` in every project again.
 */
export function findProjectByRemote(parsedUrl: ParsedCloneUrl, now = Date.now()) {
  const key = parsedUrl.normalizedUrl
  const cached = scans.get(key)
  if (cached !== undefined && now - cached.at < SCAN_CACHE_TTL_MS) return cached.projectPath
  const projectPath = scanProjectRemotes(parsedUrl)
  // A scan that failed is not an answer worth keeping.
  projectPath.catch(() => scans.delete(key))
  scans.delete(key)
  scans.set(key, { at: now, projectPath })
  const oldest = scans.keys().next()
  if (scans.size > SCAN_CACHE_LIMIT && !oldest.done) scans.delete(oldest.value)
  return projectPath
}

/** Forgets every scan: a clone that registers a project changes the answer. */
export function forgetProjectRemoteScans() {
  scans.clear()
}
