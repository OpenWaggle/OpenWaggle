import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import * as Redacted from 'effect/Redacted'
import type { GitSignIn } from '../git/git-host-credential'
import type { ProviderCredentialResult } from './provider-credential'
import { resolveProviderCredential } from './provider-credential-host'

/*
 * How Git signs in to fetch a request's head (Work on this, and a Session's checkout of a request).
 * On TanStack Source, Git presents the token the change-request service reads with (ADR 0098: a
 * token saved in Settings, then `SRC_TOKEN`, then the `src` CLI's sign-in), so a person with a
 * saved token and no `src` login can fetch a private repository's head. GitHub and GitLab keep
 * Git's own sign-in, which `gh` and `glab` set up.
 */

const GIT_OWN: GitSignIn = { credential: null, advice: null }

/** The resolver's answer for the repository as a Git sign-in. */
function sourceGitSignIn(
  repository: SourceControlRepositoryIdentity,
  resolved: ProviderCredentialResult,
) {
  const { host } = repository
  const signIn: GitSignIn = resolved.ok
    ? { credential: { host, token: Redacted.value(resolved.credential.token) }, advice: null }
    : {
        credential: null,
        advice: `OpenWaggle has no TanStack Source sign-in for ${host}, so Git fetched without one. Save a token for ${host} in Settings > Connections > Source control, or sign in with \`src auth login\`, then try again.`,
      }
  return signIn
}

/** How Git signs in to the repository's host for a fetch; never rejects. */
export async function gitSignInFor(repository: SourceControlRepositoryIdentity) {
  if (repository.provider !== 'tanstack-source') return GIT_OWN
  return sourceGitSignIn(
    repository,
    await resolveProviderCredential({
      provider: repository.provider,
      host: repository.host,
      operation: 'read',
      repository: `${repository.owner}/${repository.repository}`,
    }),
  )
}
