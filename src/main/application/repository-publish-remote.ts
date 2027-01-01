import { sourceControlHostKey } from '@shared/types/source-control'
import { runGit } from '../adapters/git/run-git'
import type { GitPinnedPushTarget } from '../services/git/push-service'

/* Remote checks for publishing a local repository (#702 story 68): names, URLs and the push target. */

/** Whether Git accepts `name` as a remote name, so nothing is created for a name `git remote add` refuses. */
export async function isValidRemoteName(projectPath: string, name: string) {
  if (name.length === 0 || name.startsWith('-') || name.includes('=')) return false
  const result = await runGit(projectPath, [
    'check-ref-format',
    '--allow-onelevel',
    `refs/remotes/${name}`,
  ])
  return result.code === 0
}

/** The characters of a clone URL OpenWaggle puts in a command: no space, quote, `;`, `$`, backtick or the like. */
const PLAIN_CLONE_URL = /^[A-Za-z0-9._~%+=,:@/-]+$/u

/**
 * Whether the clone URL a host answered with is a plain, normalised https URL on the host the
 * person chose. A host that answers with another host's URL would have OpenWaggle add, and push the
 * branch to, that other host. A URL that needs normalising or holds shell metacharacters is
 * refused too, since it is shown as a command to run by hand.
 */
export function cloneUrlIsOnHost(cloneUrl: string, host: string) {
  if (!URL.canParse(cloneUrl) || !PLAIN_CLONE_URL.test(cloneUrl)) return false
  const url = new URL(cloneUrl)
  // A URL with credentials would be stored in the repository's config and sent to the host.
  return (
    url.href === cloneUrl &&
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.host.toLowerCase() === sourceControlHostKey(host)
  )
}

/** The upstream the branch has now as `remote/branch`, or null: a publish leaves an existing one alone. */
export async function readBranchUpstreamLabel(projectPath: string, branch: string) {
  const result = await runGit(projectPath, [
    'for-each-ref',
    '--format=%(upstream:short)',
    `refs/heads/${branch}`,
  ])
  const label = result.code === 0 ? result.stdout.trim() : ''
  return label.length > 0 ? label : null
}

/**
 * The push target that sends the branch to exactly `remote`, whatever `branch.<b>.pushRemote`,
 * `remote.pushDefault` or the branch's upstream say. It keeps an upstream the branch already has
 * (`replacesUpstream: false`) and sets one only when there is none.
 */
export async function resolvePublishPushTarget(
  projectPath: string,
  remote: string,
  branch: string,
) {
  const result = await runGit(projectPath, ['remote', 'get-url', '--push', '--all', remote])
  const pushUrls = [
    ...new Set(
      result.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    ),
  ]
  if (result.code !== 0 || pushUrls.length === 0) {
    return {
      ok: false as const,
      message: `Could not read the push URL of remote "${remote}": ${result.stderr.trim() || 'no URL'}`,
    }
  }
  const target: GitPinnedPushTarget = {
    sourceBranch: branch,
    remote,
    branch,
    pushUrls,
    replacesUpstream: false,
  }
  return { ok: true as const, target }
}
