import { readSourceControlCliHosts } from '../../services/source-control/cli-host-config'
import { getSourceControlCliEnvForAccountToken } from '../../services/source-control/source-control-environment'
import { type CliResult, runCli } from './cli-runner'

/** The Provider account remembered for one repository (ADR 0048). */
export interface ProviderAccountPreference {
  readonly preferredLogin: string | null
}

/** Runs a repository-scoped gh write as the account remembered for the repository. */
export interface GithubAccountRunner {
  /**
   * A write (a checkout): run once, as the remembered account, else gh's active account. A write
   * is never retried as someone else. The reads that choose and remember the account are the
   * GitHub driver's (github-change-requests/github-account-reads.ts).
   */
  readonly runWrite: (args: readonly string[], cwd: string) => Promise<CliResult>
}

interface AccountCandidate {
  readonly login: string
  readonly active: boolean
}

function unreadableTokenResult(login: string) {
  return {
    stdout: '',
    stderr: `Could not read the stored gh sign-in for @${login}. Sign in again with gh auth login.`,
    code: 1,
    missing: false,
  } satisfies CliResult
}

/**
 * A gh runner for one host that runs as the remembered account with that account's own token
 * (`gh auth token --user`), for that one command only (ADR 0048). gh's active account is never
 * switched, and inherited token variables stay stripped.
 */
export function createGithubAccountRunner(host: string, preference: ProviderAccountPreference) {
  async function envFor(candidate: AccountCandidate, cwd: string) {
    if (candidate.active) return { ok: true as const, env: undefined }
    const token = await runCli(
      'gh',
      ['auth', 'token', '--hostname', host, '--user', candidate.login],
      cwd,
    )
    const value = token.stdout.trim()
    if (token.code !== 0 || !value) return { ok: false as const }
    return { ok: true as const, env: getSourceControlCliEnvForAccountToken('github', host, value) }
  }

  async function runWrite(args: readonly string[], cwd: string) {
    const hosts = await readSourceControlCliHosts()
    const accounts = hosts.github.find((entry) => entry.host === host.toLowerCase())?.accounts ?? []
    const remembered = accounts.find((account) => account.login === preference.preferredLogin)
    const candidate = remembered ?? accounts.find((account) => account.active)
    if (!candidate) return runCli('gh', args, cwd)
    const env = await envFor(candidate, cwd)
    // Never fall back to another identity for a write: say which account could not be used.
    if (!env.ok) return unreadableTokenResult(candidate.login)
    return runCli('gh', args, cwd, env.env ? { env: env.env } : {})
  }

  const runner: GithubAccountRunner = { runWrite }
  return runner
}
