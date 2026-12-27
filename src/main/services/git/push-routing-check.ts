import { loadPullRequestTools } from '../../adapters/pi/pull-request-tools/pull-request-tools-extension'
import type { GitSignIn } from './git-host-credential'

/**
 * How a push signs in, and why it must not run: the sign-in's refusal, then, for a push that
 * presents a token, the repository's own TLS and routing config, which would send it to another
 * server (ADR 0109). That check loads with the fetch's, in the pull request tools' module
 * (`pushRoutingRefusal` in `git-token-fetch.ts`).
 */
/** A push whose config check could not load: it did not run, so it presented nothing. */
const ROUTING_CHECK_UNAVAILABLE =
  "OpenWaggle could not check this repository's Git config, so it did not push with its token. Reinstalling may help."

export async function signInToPush(
  projectPath: string,
  remote: string,
  remoteUrl: string | null,
  signIn: (projectPath: string, pushUrl: string) => Promise<GitSignIn>,
) {
  if (remoteUrl === null) return { gitSignIn: null, refusal: null }
  const gitSignIn = await signIn(projectPath, remoteUrl)
  const { credential, refusal = null } = gitSignIn
  if (refusal !== null || credential === null) return { gitSignIn, refusal }
  const tools = await loadPullRequestTools().catch(() => null)
  return {
    gitSignIn,
    refusal:
      tools === null
        ? ROUTING_CHECK_UNAVAILABLE
        : await tools.pushRoutingRefusal(projectPath, remote, remoteUrl, credential),
  }
}
