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
 * A repository setting that changes where the request goes or which TLS certificate is trusted
 * (`http.sslVerify`, `http.sslCAInfo`, `http.proxy`, `http.curloptResolve`, `remote.<name>.proxy`)
 * would send the request, token included, to a server the agent runs, and a command-scope pin
 * cannot undo it without breaking the person's own global proxy or CA. So the folder's config is
 * read first, with its scopes: when the repository's own config (`local` or `worktree`, files it
 * includes too) sets any `http.*` key or the remote's `proxy*`, no token is presented and the
 * command runs on Git's own sign-in, with a sentence that names the setting.
 *
 * What is left: the config check and the fetch are two commands, so a write to `.git/config`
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
  const result = await runGit(projectPath, ['remote', 'get-url', remoteName])
  if (result.code !== 0) return false
  const address = URL.parse(result.stdout.trim())
  return address?.protocol === 'https:' && address.host.toLowerCase() === host
}

/** `git config --show-scope -z --list` gives each entry as a scope field, then a key and value. */
const FIELDS_PER_ENTRY = 2

/** Scopes whose config the repository's folder holds, and so a Run's agent can write. */
const REPOSITORY_SCOPES: ReadonlySet<string> = new Set(['local', 'worktree'])

/**
 * The first key of the repository's own config that routes the request or changes the TLS trust:
 * any `http.*` (the `http.<url>.*` form too), or the remote's `proxy` and `proxyAuthMethod`.
 * Answers `null` when there is none, and the config read's own failure as a key too.
 */
async function routingSetting(projectPath: string, remoteName: string) {
  const listed = await runGit(projectPath, ['config', '--show-scope', '-z', '--list', '--includes'])
  if (listed.code !== 0) return 'its Git config, which Git could not read'
  const fields = listed.stdout.split('\0')
  const remoteProxy = `remote.${remoteName}.proxy`
  for (let index = 0; index + 1 < fields.length; index += FIELDS_PER_ENTRY) {
    const scope = fields[index] ?? ''
    const key = (fields[index + 1] ?? '').split('\n')[0] ?? ''
    if (!REPOSITORY_SCOPES.has(scope)) continue
    if (key.startsWith('http.') || key.startsWith(remoteProxy)) return key
  }
  return null
}

/** The options before a Git command's arguments, and the variables for `networkGitOptions`. */
export interface TokenFetchGit {
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
  /** Why no token was presented, for the person when the command fails; null otherwise. */
  readonly advice: string | null
}

/** Git's own sign-in, with nothing to say. */
export const OWN_SIGN_IN: TokenFetchGit = { args: [], env: {}, advice: null }

/**
 * How a fetch or `ls-remote` runs: signed in with `credential` and locked down as above when the
 * remote is HTTPS on its host and the repository's config routes nothing, Git's own sign-in
 * otherwise. The caller still bounds the command with `networkGitOptions(timeout, env)`.
 */
export async function tokenFetchGit(
  projectPath: string,
  remoteName: string,
  credential: GitHostCredential | null,
) {
  if (credential === null || !(await fetchesFromHost(projectPath, remoteName, credential.host))) {
    return OWN_SIGN_IN
  }
  const setting = await routingSetting(projectPath, remoteName)
  if (setting !== null) {
    const refused: TokenFetchGit = {
      ...OWN_SIGN_IN,
      advice: `OpenWaggle did not use its token for ${credential.host}, because this repository sets ${setting} in its own Git config, which can send the token to another server. Remove that setting, or sign Git in to ${credential.host} yourself, then try again.`,
    }
    return refused
  }
  const noHooks = platformPath().join(process.execPath, 'openwaggle-no-hooks')
  const config = [`core.hooksPath=${noHooks}`, ...LOCKED_CONFIG]
  const signedIn: TokenFetchGit = {
    advice: null,
    args: config.flatMap((entry) => ['-c', entry]),
    env: { ...gitHostCredentialEnvironment(credential), GIT_ALLOW_PROTOCOL: 'https' },
  }
  return signedIn
}
