import type {
  ChangeRequestResult,
  OpenChangeRequestPayload,
  SourceControlAuthResult,
  SourceControlFailure,
  SourceControlRepositoryIdentity,
  VcsChangeRequest,
} from '@shared/types/git'
import type { SourceControlProvider } from '../../ports/source-control-provider'
import { parseGhAuthStatus } from './auth-parse'
import { mapGhPullRequest } from './change-request-summary-parse'
import { runCli } from './cli-runner'
import {
  classifyFailure,
  cliMissingFailure,
  type GhRun,
  invalidRepositoryFailure,
  noAccountAccessFailure,
} from './gh-cli-failures'
import { createGitHubPullRequest, GITHUB_PR_SUMMARY_FIELDS } from './gh-cli-pull-request-creation'
import { createGithubAccountRunner, type ProviderAccountPreference } from './github-account-runner'
import {
  githubRepositorySelector,
  repositoryBoundChangeRequestReference,
  resolveRepositoryChangeRequestIdentity,
} from './repository-context'

export interface SourceControlProviderOptions {
  /** Remembered Provider account for this repository; enables trying the host's other accounts. */
  readonly accountPreference?: ProviderAccountPreference
}

function verifiedPullRequest<TChangeRequest extends VcsChangeRequest>(
  repository: SourceControlRepositoryIdentity,
  changeRequest: TChangeRequest,
) {
  const identity = resolveRepositoryChangeRequestIdentity(repository, changeRequest.url)
  const request: TChangeRequest | null = identity ? { ...changeRequest, url: identity.url } : null
  return request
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

async function viewPullRequest(
  run: GhRun,
  repository: SourceControlRepositoryIdentity,
  projectPath: string,
  ref: string,
) {
  const boundReference = repositoryBoundChangeRequestReference(repository, ref)
  if (!boundReference) return invalidRepositoryFailure()
  const result = await run(
    [
      'pr',
      'view',
      boundReference,
      '--repo',
      githubRepositorySelector(repository),
      '--json',
      GITHUB_PR_SUMMARY_FIELDS,
    ],
    projectPath,
  )
  if (result.code !== 0) return classifyFailure(result)
  const changeRequest = mapGhPullRequest(safeJsonParse(result.stdout))
  if (!changeRequest) {
    const value: ChangeRequestResult = {
      ok: false,
      code: 'no-change-request',
      message: 'No pull request found for ref.',
    }
    return value
  }
  const verified = verifiedPullRequest(repository, changeRequest)
  const value: ChangeRequestResult = verified
    ? { ok: true, changeRequest: verified }
    : invalidRepositoryFailure()
  return value
}

export function createGithubProvider(
  repository: SourceControlRepositoryIdentity,
  options: SourceControlProviderOptions = {},
) {
  const accounts = options.accountPreference
    ? createGithubAccountRunner(repository.host, options.accountPreference)
    : null
  const run: GhRun = accounts ? accounts.run : (args, cwd) => runCli('gh', args, cwd)
  const runWrite: GhRun = accounts ? accounts.runWrite : run
  async function bound<T extends { readonly ok: boolean }>(operation: () => Promise<T>) {
    const result = await operation()
    const unreachable = accounts?.unreachableBy() ?? null
    const value: T | SourceControlFailure =
      !result.ok && unreachable && unreachable.length > 0
        ? noAccountAccessFailure(repository, unreachable)
        : result
    return value
  }
  const provider: SourceControlProvider = {
    id: 'github',
    authStatus: (projectPath) => authStatus(repository, projectPath),
    openChangeRequest: (projectPath: string, payload: OpenChangeRequestPayload) =>
      bound(() =>
        createGitHubPullRequest(projectPath, payload, repository, {
          classifyFailure,
          viewPullRequest: (path, ref) => viewPullRequest(run, repository, path, ref),
          run,
          runWrite,
        }),
      ),
    checkoutChangeRequest: (projectPath: string, reference: string) =>
      bound(async () => {
        const boundReference = repositoryBoundChangeRequestReference(repository, reference)
        if (!boundReference) return invalidRepositoryFailure()
        const result = await runWrite(
          ['pr', 'checkout', boundReference, '--repo', githubRepositorySelector(repository)],
          projectPath,
        )
        if (result.code !== 0) return classifyFailure(result)
        return { ok: true as const, reference: boundReference }
      }),
  }
  return provider
}

function safeJsonParse(text: string) {
  try {
    const result: unknown = JSON.parse(text)
    return result
  } catch {
    return null
  }
}
