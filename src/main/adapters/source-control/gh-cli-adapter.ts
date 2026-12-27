import type { SourceControlAuthResult, SourceControlRepositoryIdentity } from '@shared/types/git'
import type { SourceControlProvider } from '../../ports/source-control-provider'
import { parseGhAuthStatus } from './auth-parse'
import { runCli } from './cli-runner'
import {
  classifyFailure,
  cliMissingFailure,
  type GhRun,
  invalidRepositoryFailure,
} from './gh-cli-failures'
import { createGithubAccountRunner, type ProviderAccountPreference } from './github-account-runner'
import {
  githubRepositorySelector,
  repositoryBoundChangeRequestReference,
} from './repository-context'

export interface SourceControlProviderOptions {
  /** Remembered Provider account for this repository; a checkout runs as it. */
  readonly accountPreference?: ProviderAccountPreference
}

async function authStatus(repository: SourceControlRepositoryIdentity, projectPath: string) {
  const result = await runCli(
    'gh',
    ['auth', 'status', '--active', '--hostname', repository.host],
    projectPath,
  )
  if (result.missing) return cliMissingFailure()
  const status = parseGhAuthStatus(result.stdout, result.stderr)
  if (status.authenticated && status.host?.toLowerCase() !== repository.host.toLowerCase()) {
    return invalidRepositoryFailure()
  }
  const value: SourceControlAuthResult = { ok: true, status }
  return value
}

export function createGithubProvider(
  repository: SourceControlRepositoryIdentity,
  options: SourceControlProviderOptions = {},
) {
  const runWrite: GhRun = options.accountPreference
    ? createGithubAccountRunner(repository.host, options.accountPreference).runWrite
    : (args, cwd) => runCli('gh', args, cwd)
  const provider: SourceControlProvider = {
    id: 'github',
    authStatus: (projectPath) => authStatus(repository, projectPath),
    checkoutChangeRequest: async (projectPath: string, reference: string) => {
      const boundReference = repositoryBoundChangeRequestReference(repository, reference)
      if (!boundReference) return invalidRepositoryFailure()
      const result = await runWrite(
        ['pr', 'checkout', boundReference, '--repo', githubRepositorySelector(repository)],
        projectPath,
      )
      if (result.code !== 0) return classifyFailure(result)
      return { ok: true as const, reference: boundReference }
    },
  }
  return provider
}
