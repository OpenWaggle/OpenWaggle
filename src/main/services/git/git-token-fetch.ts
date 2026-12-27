import { runGit } from '../../adapters/git/run-git'
import { platformPath } from '../../platform/platform-services'
import { type GitHostCredential, gitHostCredentialEnvironment } from './git-host-credential'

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
 * What is left: a repository setting that changes how the TLS connection is trusted
 * (`http.sslVerify`, `http.sslCAInfo`, a proxy, `http.curloptResolve`) could send the request,
 * token included, to a server the agent runs; and anything the agent writes outside the
 * repository (the person's global config, a folder on `PATH`) is outside this boundary.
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
  const result = await runGit(projectPath, ['remote', 'get-url', remoteName])
  if (result.code !== 0) return false
  const address = URL.parse(result.stdout.trim())
  return address?.protocol === 'https:' && address.host.toLowerCase() === host
}

/** The options before a Git command's arguments, and the variables for `networkGitOptions`. */
export interface TokenFetchGit {
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
}

/**
 * How a fetch or `ls-remote` runs: signed in with `credential` and locked down as above when the
 * remote is HTTPS on its host, Git's own sign-in otherwise. The caller still bounds the command
 * with `networkGitOptions(timeout, env)`.
 */
export async function tokenFetchGit(
  projectPath: string,
  remoteName: string,
  credential: GitHostCredential | null,
) {
  if (credential === null || !(await fetchesFromHost(projectPath, remoteName, credential.host))) {
    const own: TokenFetchGit = { args: [], env: {} }
    return own
  }
  const noHooks = platformPath().join(process.execPath, 'openwaggle-no-hooks')
  const config = [`core.hooksPath=${noHooks}`, ...LOCKED_CONFIG]
  const signedIn: TokenFetchGit = {
    args: config.flatMap((setting) => ['-c', setting]),
    env: { ...gitHostCredentialEnvironment(credential), GIT_ALLOW_PROTOCOL: 'https' },
  }
  return signedIn
}
