import type { SourceControlProviderId } from '@shared/types/change-request'
import type { ChangeRequestFailureCode } from '@shared/types/change-request-driver'
import type { RepositoryPublishFailureCode } from '@shared/types/repository-publish'
import { sourceControlHostKey } from '@shared/types/source-control'
import * as Effect from 'effect/Effect'
import { isGitRepository, runGit } from '../adapters/git/run-git'
import { GIT_LOCAL_MUTATION_WAIT_LIMIT_MS } from '../services/git/git-mutation-bounds'
import { withGitMutationLock } from '../services/git/mutation-lock'
import type { ChangeRequestPageBackend } from '../services/source-control/change-request-page-backend'
import { createLiveSourceControlResolutionDeps } from '../services/source-control/live-resolution-deps'
import { resolveSourceControlRemotes } from '../services/source-control/source-control-remote-resolution'
import { resolutionPreferences } from '../services/source-control/source-control-settings-access'

/* Local Git helpers for publishing a local repository to a connected host (#702 story 68). */

const ALREADY_EXISTS_PATTERN =
  /\balready exists\b|\bhas already been taken\b|\bname.*already.*taken\b|\balready in use\b/iu

export const DEFAULT_PROVIDER_REMOTE: Readonly<Record<SourceControlProviderId, string>> = {
  github: 'github',
  gitlab: 'gitlab',
  'tanstack-source': 'source',
}

export interface LocalGitInspectionOk {
  readonly ok: true
  readonly branch: string
  readonly existingRemoteNames: ReadonlySet<string>
  readonly existingHostKeys: ReadonlySet<string>
}

export interface LocalGitInspectionRefusal {
  readonly ok: false
  readonly reason: 'not-git-repo' | 'detached-head' | 'no-commits'
  readonly message: string
}

export type LocalGitInspection = LocalGitInspectionOk | LocalGitInspectionRefusal

export function publishHostKey(provider: SourceControlProviderId, host: string) {
  return `${provider}:${sourceControlHostKey(host)}`
}

/**
 * Picks the remote name to add for `(provider, host)`: `origin` when `origin` is absent, else the
 * provider's default remote name (`github`, `gitlab`, `source`), else a sanitized host label.
 * Returns null when every candidate remote name is already taken in this repository.
 */
export function choosePublishRemoteName(
  existingRemoteNames: ReadonlySet<string>,
  provider: SourceControlProviderId,
  host: string,
) {
  if (!existingRemoteNames.has('origin')) return 'origin'
  const providerRemote = DEFAULT_PROVIDER_REMOTE[provider]
  if (!existingRemoteNames.has(providerRemote)) return providerRemote
  const hostLabel = sourceControlHostKey(host)
    .replace(/[^a-z0-9._-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  if (hostLabel.length > 0 && !existingRemoteNames.has(hostLabel)) return hostLabel
  return null
}

/** Maps a change-request driver failure into a repository publish failure code. */
export function mapPublishFailureCode(code: ChangeRequestFailureCode, message: string) {
  const mapped: RepositoryPublishFailureCode =
    code === 'rejected' && ALREADY_EXISTS_PATTERN.test(message)
      ? 'already-exists'
      : code === 'not-authenticated' || code === 'cli-missing'
        ? 'not-authenticated'
        : code === 'forbidden'
          ? 'forbidden'
          : code === 'rate-limited'
            ? 'rate-limited'
            : code === 'unsupported'
              ? 'unsupported'
              : code === 'rejected' || code === 'invalid-target'
                ? 'rejected'
                : 'unknown'
  return mapped
}

async function listAllRemoteNames(projectPath: string) {
  const result = await runGit(projectPath, ['remote'])
  if (result.code !== 0) return new Set<string>()
  return new Set(
    result.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0),
  )
}

/** Inspects a local directory's Git repository state, active branch, commits, and configured remotes. */
export async function inspectLocalGitRepository(
  projectPath: string,
  backend: ChangeRequestPageBackend,
) {
  if (!(await isGitRepository(projectPath))) {
    const refusal: LocalGitInspection = {
      ok: false,
      reason: 'not-git-repo',
      message: 'This folder is not a Git repository.',
    }
    return refusal
  }
  const [branchResult, headResult] = await Promise.all([
    runGit(projectPath, ['symbolic-ref', '--short', 'HEAD']),
    runGit(projectPath, ['rev-parse', '--verify', 'HEAD']),
  ])
  if (branchResult.code !== 0) {
    const refusal: LocalGitInspection =
      headResult.code === 0
        ? {
            ok: false,
            reason: 'detached-head',
            message: 'Check out a branch before publishing this repository (HEAD is detached).',
          }
        : {
            ok: false,
            reason: 'no-commits',
            message: 'Make at least one commit before publishing this repository.',
          }
    return refusal
  }
  const branch = branchResult.stdout.trim()
  if (branch.length === 0) {
    const refusal: LocalGitInspection = {
      ok: false,
      reason: 'detached-head',
      message: 'Check out a branch before publishing this repository.',
    }
    return refusal
  }
  if (headResult.code !== 0) {
    const refusal: LocalGitInspection = {
      ok: false,
      reason: 'no-commits',
      message: 'Make at least one commit before publishing this repository.',
    }
    return refusal
  }
  const [existingRemoteNames, resolvedRemotes] = await Promise.all([
    listAllRemoteNames(projectPath),
    resolveSourceControlRemotes(
      { workingPath: projectPath, projectPath },
      createLiveSourceControlResolutionDeps(resolutionPreferences(backend.access())),
    ).catch(() => []),
  ])
  const existingHostKeys = new Set(
    resolvedRemotes.map((entry) =>
      publishHostKey(entry.repository.provider, entry.repository.host),
    ),
  )
  const ready: LocalGitInspection = { ok: true, branch, existingRemoteNames, existingHostKeys }
  return ready
}

/** Adds `remoteName` under `withGitMutationLock`, refusing if a remote with that name appeared concurrently. */
export function addPublishRemoteLocked(projectPath: string, remoteName: string, cloneUrl: string) {
  return withGitMutationLock(
    projectPath,
    Effect.promise(async () => {
      const existing = await runGit(projectPath, ['remote', 'get-url', '--', remoteName])
      if (existing.code === 0) {
        return {
          ok: false as const,
          message: `Remote "${remoteName}" already exists in this repository, so OpenWaggle did not overwrite it.`,
        }
      }
      const added = await runGit(projectPath, ['remote', 'add', '--', remoteName, cloneUrl])
      if (added.code !== 0) {
        const detail = added.stderr.trim() || `git remote add exited with code ${added.code}.`
        return {
          ok: false as const,
          message: `Could not add remote "${remoteName}": ${detail}`,
        }
      }
      return { ok: true as const }
    }),
    {
      waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
      refused: (sentence) => ({ ok: false as const, message: sentence }),
    },
  ).pipe(
    Effect.catch((error: unknown) =>
      Effect.succeed({
        ok: false as const,
        message: error instanceof Error ? error.message : String(error),
      }),
    ),
  )
}
