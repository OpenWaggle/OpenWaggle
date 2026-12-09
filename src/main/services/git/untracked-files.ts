import { nulSeparatedEntries } from './git-output-stream'
import { streamGit } from './shared'
import { GIT_RAW_PATHS } from './status-constants'

/**
 * The untracked files of `projectPath`'s repository that Git does not ignore, repository-relative,
 * in Git's order: what Status counts, the Changes panel lists and Revert all deletes. A nested
 * repository is one entry ending in `/`, since Git does not look into it. Keeps the first `limit`
 * paths and counts every one. Read as Git writes it, with no buffer limit, under the Git read
 * bounds. Null when Git could not list them.
 */
export async function listUntrackedFiles(projectPath: string, limit = Number.POSITIVE_INFINITY) {
  const paths: string[] = []
  let total = 0
  const entries = nulSeparatedEntries((entry) => {
    total += 1
    if (paths.length < limit) paths.push(entry)
  })
  const result = await streamGit(
    projectPath,
    [
      ...GIT_RAW_PATHS,
      'ls-files',
      '--others',
      '--exclude-standard',
      '--full-name',
      '-z',
      '--',
      ':/',
    ],
    (chunk) => entries.push(chunk),
  )
  entries.end()
  return result.code === 0 ? { paths, total } : null
}
