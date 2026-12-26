import type {
  ChangeRequestResult,
  SourceControlAuthResult,
  SourceControlFailure,
  SourceControlRepositoryIdentity,
  VcsChangeRequest,
} from '@shared/types/git'
import type { SourceControlProvider } from '../../ports/source-control-provider'
import { parseGlabAuthStatus } from './auth-parse'
import { mapGlabMergeRequest } from './change-request-summary-parse'
import { type CliResult, runCli } from './cli-runner'
import { createGitlabMergeRequest } from './glab-cli-merge-request-creation'
import {
  gitlabRepositorySelector,
  repositoryBoundChangeRequestReference,
  resolveRepositoryChangeRequestIdentity,
} from './repository-context'

function cliMissingFailure() {
  const failure: SourceControlFailure = {
    ok: false,
    code: 'cli-missing',
    message: 'GitLab CLI (glab) is not installed.',
  }
  return failure
}

function invalidRepositoryFailure() {
  const failure: SourceControlFailure = {
    ok: false,
    code: 'invalid-target',
    message: 'GitLab CLI returned a merge request outside the approved repository.',
  }
  return failure
}

function classifyFailure(result: CliResult) {
  if (result.missing) return cliMissingFailure()
  const lower = result.stderr.toLowerCase()
  if (lower.includes('not found') || lower.includes('no merge request')) {
    const failure: SourceControlFailure = {
      ok: false,
      code: 'no-change-request',
      message: 'No merge request found for ref.',
    }
    return failure
  }
  if (/auth|logged in|authentication/i.test(result.stderr)) {
    const failure: SourceControlFailure = {
      ok: false,
      code: 'not-authenticated',
      message: result.stderr.trim() || 'Not authenticated with GitLab. Run `glab auth login`.',
    }
    return failure
  }
  const failure: SourceControlFailure = {
    ok: false,
    code: 'unknown',
    message: result.stderr.trim() || 'GitLab CLI command failed.',
  }
  return failure
}

function verifiedMergeRequest<TChangeRequest extends VcsChangeRequest>(
  repository: SourceControlRepositoryIdentity,
  changeRequest: TChangeRequest,
) {
  const identity = resolveRepositoryChangeRequestIdentity(repository, changeRequest.url)
  const request: TChangeRequest | null = identity ? { ...changeRequest, url: identity.url } : null
  return request
}

async function authStatus(repository: SourceControlRepositoryIdentity, projectPath: string) {
  const result = await runCli(
    'glab',
    ['auth', 'status', '--hostname', repository.host],
    projectPath,
  )
  if (result.missing) return cliMissingFailure()
  const status = parseGlabAuthStatus(result.stdout, result.stderr)
  if (status.authenticated && status.host?.toLowerCase() !== repository.host.toLowerCase()) {
    return invalidRepositoryFailure()
  }
  return { ok: true, status } satisfies SourceControlAuthResult
}

async function viewMergeRequest(
  repository: SourceControlRepositoryIdentity,
  projectPath: string,
  ref: string,
) {
  const boundReference = repositoryBoundChangeRequestReference(repository, ref)
  if (!boundReference) return invalidRepositoryFailure()
  const result = await runCli(
    'glab',
    ['mr', 'view', boundReference, '--repo', gitlabRepositorySelector(repository), '-F', 'json'],
    projectPath,
  )
  if (result.code !== 0) return classifyFailure(result)
  const changeRequest = mapGlabMergeRequest(safeJsonParse(result.stdout))
  if (!changeRequest) {
    const value: ChangeRequestResult = {
      ok: false,
      code: 'no-change-request',
      message: 'No merge request found for ref.',
    }
    return value
  }
  const verified = verifiedMergeRequest(repository, changeRequest)
  return verified ? ({ ok: true, changeRequest: verified } as const) : invalidRepositoryFailure()
}

export function createGitlabProvider(repository: SourceControlRepositoryIdentity) {
  const provider: SourceControlProvider = {
    id: 'gitlab',
    authStatus: (projectPath) => authStatus(repository, projectPath),
    openChangeRequest: (projectPath, payload) =>
      createGitlabMergeRequest(repository, projectPath, payload, {
        classifyFailure,
        invalidRepositoryFailure,
        viewMergeRequest: (path, ref) => viewMergeRequest(repository, path, ref),
      }),
    checkoutChangeRequest: async (projectPath: string, reference: string) => {
      const boundReference = repositoryBoundChangeRequestReference(repository, reference)
      if (!boundReference) return invalidRepositoryFailure()
      const result = await runCli(
        'glab',
        ['mr', 'checkout', boundReference, '--repo', gitlabRepositorySelector(repository)],
        projectPath,
      )
      if (result.code !== 0) return classifyFailure(result)
      return { ok: true, reference: boundReference }
    },
  }
  return provider
}

function safeJsonParse(text: string) {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed
  } catch {
    return null
  }
}
