import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import * as Redacted from 'effect/Redacted'
import type { GitSignIn } from '../git/git-host-credential'
import type { ProviderCredentialFailure, ProviderCredentialResult } from './provider-credential'
import { resolveProviderCredential } from './provider-credential-host'
import { sourceControlSettingsAccess } from './source-control-runtime'
import { resolveLiveRemoteUrlRepository } from './working-tree-source-control'

/*
 * How Git signs in to fetch a request's head (Work on this, and a Session's checkout of a request)
 * and to push the branch a stacked action creates a request for.
 * On TanStack Source, Git presents the token the change-request service reads with (ADR 0098: a
 * token saved in Settings, then `SRC_TOKEN`, then the `src` CLI's sign-in), so a person with a
 * saved token and no `src` login can fetch a private repository's head. A push the resolver
 * refuses runs on Git's own sign-in only when nobody is signed in for the repository at all
 * (`leavesGitItsOwn`); otherwise it does not run. GitHub and GitLab keep Git's own sign-in, which
 * `gh` and `glab` set up.
 */

const GIT_OWN: GitSignIn = { credential: null, advice: null }

/** What Git signs in for: a fetch reads with the read credential, a push with the write one. */
type GitSignInUse = 'fetch' | 'push'

const USE = {
  fetch: { operation: 'read', did: 'fetched' },
  push: { operation: 'write', did: 'pushed' },
} as const

/**
 * Whether a refusal leaves Git its own sign-in: no token is saved or set, `src` holds no account
 * for the host, and no account is remembered for the repository. The resolver then answers
 * `not-authenticated` or `cli-missing` from the CLI naming no account. Any other refusal (a remembered
 * account `src` gives no token for, a saved token that does not open, a failed lookup) stops a
 * push, which Git would otherwise send as whoever its own sign-in is.
 */
function leavesGitItsOwn(resolved: ProviderCredentialFailure) {
  return resolved.source === 'cli' && resolved.account === null
}

/** The resolver's answer for the repository as a Git sign-in. */
function sourceGitSignIn(
  repository: SourceControlRepositoryIdentity,
  resolved: ProviderCredentialResult,
  use: GitSignInUse,
) {
  const { host } = repository
  if (resolved.ok) {
    const signedIn: GitSignIn = {
      credential: { host, token: Redacted.value(resolved.credential.token) },
      advice: null,
    }
    return signedIn
  }
  if (use === 'push' && !leavesGitItsOwn(resolved)) {
    const refused: GitSignIn = { credential: null, advice: null, refusal: resolved.message }
    return refused
  }
  const signIn: GitSignIn = {
    credential: null,
    advice: `OpenWaggle has no TanStack Source sign-in for ${host}, so Git ${USE[use].did} without one. Save a token for ${host} in Settings > Connections > Source control, or sign in with \`src auth login\`, then try again.`,
  }
  return signIn
}

/** How Git signs in to the repository's host for a fetch or a push; never rejects. */
export async function gitSignInFor(
  repository: SourceControlRepositoryIdentity,
  use: GitSignInUse = 'fetch',
) {
  if (repository.provider !== 'tanstack-source') return GIT_OWN
  return sourceGitSignIn(
    repository,
    await resolveProviderCredential({
      provider: repository.provider,
      host: repository.host,
      operation: USE[use].operation,
      repository: `${repository.owner}/${repository.repository}`,
    }),
    use,
  )
}

/**
 * How Git signs in to push to a URL: as {@link gitSignInFor} for the repository the URL names,
 * so a TanStack Source push presents the resolver's write token, and any other keeps Git's own.
 */
export async function gitPushSignIn(projectPath: string, pushUrl: string) {
  const resolved = await resolveLiveRemoteUrlRepository(
    projectPath,
    pushUrl,
    sourceControlSettingsAccess(),
  )
  return resolved === null ? GIT_OWN : gitSignInFor(resolved.repository, 'push')
}
