import { match } from '@openwaggle/ts-match'
import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import { type SourceControlProviderSource } from '@shared/types/source-control'
import { answeredByGitHub, parseChangeRequestUrl } from '@shared/utils/change-request-url'
import type { PullRequestToolEnv, ResolvedPullRequest } from './pull-request-tool-context'
import { failed } from './pull-request-tool-result'

/*
 * Which request, or which repository, a call names (issue #702, "Agent tools"): a `url`, a `number`
 * with an optional `repository` on the remote's host, or neither for the request of the Session's
 * branch. The repository defaults to the Session's remote, decided by the same resolver as the
 * Session Summary (ADR 0048), which may guess a provider from a host name holding "github" or
 * "gitlab" or from a nested owner path. A URL the agent supplies reaches its host only when the
 * host's provider was decided some other way: the person's choice, an approved project
 * declaration, a public host, a CLI sign-in, a git credential helper or the remote's refs.
 */

export interface PullRequestTargetParameters {
  readonly url?: string
  readonly number?: number
  readonly repository?: string
}

const PROVIDER_NAMES = SOURCE_CONTROL_PROVIDER_NAMES

/** Decisions the resolver guesses from a URL's shape, which an agent's URL never gets. */
const GUESSED_SOURCES: ReadonlySet<SourceControlProviderSource> = new Set([
  'host-name',
  'repository-path',
])

type Resolved<T> = { readonly ok: true; readonly value: T } | ReturnType<typeof failed>

function found<T>(value: T) {
  const resolved: Resolved<T> = { ok: true, value }
  return resolved
}

/** The Session remote's resolved repository, or why there is none. */
export async function sessionSourceControl(env: PullRequestToolEnv) {
  const { backend } = env.call
  const opened = await backend.openWorkingTree(env.workingPath, backend.access(), {
    probeRemote: true,
    projectPath: env.projectRoot,
  })
  if (opened.sourceControl) return found(opened.sourceControl)
  const message = match(opened.resolution)
    .with({ kind: 'no-remote' }, () => "This Session's working tree has no git remote.")
    .with(
      { kind: 'undecided' },
      ({ hostState }) =>
        `OpenWaggle does not know whether ${hostState.host} runs GitHub, GitLab or TanStack Source. Run source_control status for the next step.`,
    )
    .otherwise(
      () =>
        "OpenWaggle found no GitHub, GitLab or TanStack Source repository behind this Session's remote. Run source_control status for the next step.",
    )
  return failed('invalid-target', message)
}

/**
 * A character no repository or owner name holds that an approval key reads as syntax (`#` a
 * request, `@` a head) or a URL as a query, an escape or a break. Allowed in a name, `own/er#1`
 * would be keyed as request 1 of `own/er` and match an "Always allow" kept for `own/er`.
 */
const KEY_SYNTAX = /[#@?%\s]/u

/**
 * `owner/name` on the same host as `base`; a GitLab owner may hold groups (`group/sub/name`), and
 * TanStack Source's own `@owner/name` is read without its `@`.
 */
export function namedRepository(base: SourceControlRepositoryIdentity, value: string) {
  const trimmed = value.trim()
  const parts = (trimmed.startsWith('@') ? trimmed.slice(1) : trimmed).split('/')
  const name = parts.at(-1)
  const owner = parts.slice(0, -1)
  const valid =
    name !== undefined &&
    owner.length > 0 &&
    parts.every(
      (part) => part.length > 0 && part !== '.' && part !== '..' && !KEY_SYNTAX.test(part),
    )
  if (!valid) {
    const held = parts.join('/').match(KEY_SYNTAX)?.[0]
    const why = held === undefined ? '' : `: a name cannot hold ${JSON.stringify(held)}`
    return failed('invalid-target', `repository must be "owner/name"; "${value}" is not${why}.`)
  }
  return found<SourceControlRepositoryIdentity>({
    ...base,
    owner: owner.join('/'),
    repository: name,
  })
}

/** The repository a call names, or the Session remote's. */
export async function resolveRepository(env: PullRequestToolEnv, repository: string | undefined) {
  const session = await sessionSourceControl(env)
  if (!session.ok) return session
  if (repository === undefined) return found(session.value.repository)
  return namedRepository(session.value.repository, repository)
}

/** `owner/name#7`, or `group/project!7` for a GitLab merge request, as each host writes it. */
export function labelOf(repository: SourceControlRepositoryIdentity, number: number) {
  const sign = repository.provider === 'gitlab' ? '!' : '#'
  return `${repository.owner}/${repository.repository}${sign}${String(number)}`
}

function request(
  env: PullRequestToolEnv,
  repository: SourceControlRepositoryIdentity,
  number: number,
) {
  const value: ResolvedPullRequest = {
    target: { repository, number, workingPath: env.workingPath },
    label: labelOf(repository, number),
  }
  return found(value)
}

async function fromUrl(env: PullRequestToolEnv, url: string) {
  // The path's shape says which provider the address claims; the person's settings must agree.
  const parsed = parseChangeRequestUrl(url, answeredByGitHub)
  if (!parsed?.provider || parsed.owner === null || parsed.repository === null) {
    return failed('invalid-target', `"${url}" is not the address of a pull or merge request.`)
  }
  if (parsed.number === null) {
    return failed('invalid-target', `"${url}" is not the address of a pull or merge request.`)
  }
  const resolved = await env.call.backend.resolveRemoteRepository(
    env.workingPath,
    `https://${parsed.host}/${parsed.owner}/${parsed.repository}.git`,
  )
  if (!resolved || resolved.source === null || GUESSED_SOURCES.has(resolved.source)) {
    return failed(
      'invalid-target',
      `OpenWaggle does not know which provider runs ${parsed.host}. Ask the user to choose GitHub, GitLab or TanStack Source for it in Settings > Connections > Source control, or to let you set it with source_control.`,
    )
  }
  const { repository } = resolved
  if (repository.provider !== parsed.provider) {
    return failed(
      'invalid-target',
      `${parsed.host} runs ${PROVIDER_NAMES[repository.provider]} in the user's settings, but "${url}" is a ${PROVIDER_NAMES[parsed.provider]} address.`,
    )
  }
  return request(env, repository, parsed.number)
}

async function ofCurrentBranch(env: PullRequestToolEnv) {
  const { backend } = env.call
  const session = await sessionSourceControl(env)
  if (!session.ok) return session
  const branch = await backend.currentBranch(env.workingPath)
  if (!branch) {
    return failed(
      'invalid-target',
      "This Session's working tree is not on a branch, so it has no request of its own. Name one by url or number.",
    )
  }
  const current = await backend.findCurrentChangeRequest(
    session.value,
    env.workingPath,
    branch,
    backend.access(),
  )
  if (!current.result.ok) return current.result
  const number = parseChangeRequestUrl(current.result.changeRequest.url, answeredByGitHub)?.number
  if (number === undefined || number === null) {
    return failed(
      'unknown',
      `OpenWaggle could not read the number of ${current.result.changeRequest.url}.`,
    )
  }
  return request(env, current.repository, number)
}

/** The request a call names. */
export async function resolvePullRequest(
  env: PullRequestToolEnv,
  params: PullRequestTargetParameters,
) {
  if (params.url !== undefined) {
    if (params.number !== undefined || params.repository !== undefined) {
      return failed(
        'invalid-target',
        'Name the request by url, or by number and repository, not both.',
      )
    }
    return fromUrl(env, params.url)
  }
  if (params.number !== undefined) {
    const repository = await resolveRepository(env, params.repository)
    if (!repository.ok) return repository
    return request(env, repository.value, params.number)
  }
  if (params.repository !== undefined) {
    return failed('invalid-target', 'repository names a request only together with number.')
  }
  return ofCurrentBranch(env)
}
