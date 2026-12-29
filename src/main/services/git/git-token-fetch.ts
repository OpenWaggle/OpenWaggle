import { runGit } from '../../adapters/git/run-git'
import { platformPath } from '../../platform/platform-services'
import { type GitHostCredential, gitHostCredentialEnvironment } from './git-host-credential'
import { routingRefusal, routingSetting } from './git-routing-config'

/*
 * A fetch or `ls-remote` that presents a host token (ADR 0109: the token TanStack Source's API
 * reads with). Git hands its whole environment, the token's variable included, to everything it
 * starts, and a Run's agent can write the hooks and the config of the repository it works in. A
 * fetch needs none of the person's hooks, so these commands run with everything a repository can
 * make a fetch start switched off, at command scope, where the repository's config cannot win:
 *
 * - hooks (`reference-transaction`, and `pre-auto-gc` through an automatic gc): `core.hooksPath`
 *   names a folder under a file, which no one can make, so Git finds no hook on any system;
 * - the automatic gc and maintenance a fetch starts afterwards: `gc.auto`, `maintenance.auto`;
 * - a fetch in each submodule, under that submodule's own config: `fetch.recurseSubmodules`,
 *   `submodule.recurse`;
 * - `core.fsmonitor`, and `core.alternateRefsCommand`, which a fetch runs for each repository in
 *   `objects/info/alternates`;
 * - every transport that starts a program (`ext::`, a remote helper by `remote.<name>.vcs` or a
 *   `<helper>::` address, `file` with `remote.<name>.uploadpack`, `ssh` with `core.sshCommand`):
 *   `GIT_ALLOW_PROTOCOL=https` overrides every `protocol.*.allow` setting;
 * - credential helpers: the helper list for the host is emptied (`git-host-credential.ts`), and
 *   `networkGitOptions` empties `GIT_ASKPASS`, which `core.askPass` gives way to.
 *
 * A repository setting that changes where the request goes or which TLS certificate is trusted
 * (`http.sslVerify`, `http.sslCAInfo`, `http.proxy`, `http.curloptResolve`, `remote.<name>.proxy`)
 * would send the request, token included, to a server the agent runs, and a command-scope pin
 * cannot undo it without breaking the person's own global proxy or CA. So the folder's config is
 * read first, with its scopes: when the repository's own config (`local` or `worktree`, files it
 * includes too) sets an `http.*` key other than the six that `git-routing-config.ts` names as
 * harmless, or the remote's `proxy*`, the command does not run at all,
 * and the person reads a sentence that names the setting. Running it on Git's own sign-in instead
 * would hand the same server whatever the person's own credential helper answers for the host
 * (`src auth setup-git` writes one). A push that presents the token is checked the same way
 * (`pushRoutingRefusal`, before `push-service.ts` runs it).
 *
 * What is left: the config check and the command are two commands, so a write to `.git/config`
 * between them is not covered; and anything the agent writes outside the repository (the
 * person's global config, a folder on `PATH`) is outside this boundary.
 *
 * The token goes only to the remote's own address: a remote that is not `https://` on the
 * credential's host (an SSH remote, another host) gets Git's own sign-in, as it did before.
 */

const LOCKED_CONFIG = [
  'core.fsmonitor=false',
  'core.alternateRefsCommand=',
  'fetch.recurseSubmodules=false',
  'submodule.recurse=false',
  'gc.auto=0',
  'maintenance.auto=false',
]

/** Whether `remoteName`'s fetch address, after Git's rewrites, is HTTPS on `host`. */
async function fetchesFromHost(projectPath: string, remoteName: string, host: string) {
  const result = await runGit(projectPath, ['remote', 'get-url', '--', remoteName])
  return result.code === 0 && isHttpsOn(result.stdout, host)
}

/** The options before a Git command's arguments, and the variables for `networkGitOptions`. */
export interface TokenFetchGit {
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
}

/** Why a command that would present the token must not run; the person reads `refusal`. */
export interface TokenFetchRefused {
  readonly refusal: string
}

/** Git's own sign-in. */
export const OWN_SIGN_IN: TokenFetchGit = { args: [], env: {} }

/** Whether `address` is HTTPS on `host`, where the command-scope helper presents the token. */
function isHttpsOn(address: string, host: string) {
  const url = URL.parse(address.trim())
  return url?.protocol === 'https:' && url.host.toLowerCase() === host
}

/**
 * Why a push to `pushUrl` that would present `credential` must not run, or null: as for a fetch,
 * the repository's own config must not route it (`push-service.ts` asks before it pushes).
 */
export async function pushRoutingRefusal(
  projectPath: string,
  remoteName: string,
  pushUrl: string,
  credential: GitHostCredential,
) {
  if (!isHttpsOn(pushUrl, credential.host)) return null
  return routingRefusal(await routingSetting(projectPath, remoteName), credential.host, 'push to')
}

/**
 * How a fetch or `ls-remote` runs: signed in with `credential` and locked down as above when the
 * remote is HTTPS on its host and the repository's config routes nothing, Git's own sign-in when
 * no token would be presented, and not at all when the repository's config routes the request.
 * The caller still bounds the command with `networkGitOptions(timeout, env)`.
 */
export async function tokenFetchGit(
  projectPath: string,
  remoteName: string,
  credential: GitHostCredential | null,
) {
  if (credential === null || !(await fetchesFromHost(projectPath, remoteName, credential.host))) {
    return OWN_SIGN_IN
  }
  const refusal = routingRefusal(
    await routingSetting(projectPath, remoteName),
    credential.host,
    'fetch from',
  )
  if (refusal !== null) {
    const refused: TokenFetchRefused = { refusal }
    return refused
  }
  const noHooks = platformPath().join(process.execPath, 'openwaggle-no-hooks')
  const config = [`core.hooksPath=${noHooks}`, ...LOCKED_CONFIG]
  const signedIn: TokenFetchGit = {
    args: config.flatMap((entry) => ['-c', entry]),
    env: { ...gitHostCredentialEnvironment(credential), GIT_ALLOW_PROTOCOL: 'https' },
  }
  return signedIn
}
