import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type {
  RepositoryCloneErrorCode,
  RepositoryCloneResult,
} from '@shared/types/repository-clone'
import { sourceControlCliForProvider } from '@shared/types/source-control'
import * as Redacted from 'effect/Redacted'
import type { GitExecResult } from '../../adapters/git/run-git'
import { resolveProviderCredential } from '../source-control/provider-credential-host'
import type { GitHostCredential } from './git-host-credential'
import { redactCloneSecret } from './repository-clone-progress'

/*
 * Credential resolution and failure classification for repository clones (#702 story 69).
 */

export interface CloneSignInResolution {
  readonly credential: GitHostCredential | null
  /** Plain description of the credential source/account used, for access/auth failure hints. */
  readonly credentialLabel: string | null
  /** Resolver failure message when no credential could be resolved. */
  readonly missingHint: string | null
}

/** Resolves the credential used to clone `repository` over HTTPS, matching the provider drivers. */
export async function resolveCloneSignIn(repository: SourceControlRepositoryIdentity) {
  if (repository.provider === 'gitlab') {
    const signIn: CloneSignInResolution = {
      credential: null,
      credentialLabel: 'your GitLab / Git sign-in',
      missingHint: null,
    }
    return signIn
  }
  const resolved = await resolveProviderCredential({
    provider: repository.provider,
    host: repository.host,
    operation: 'read',
    repository: `${repository.owner}/${repository.repository}`,
  })
  if (!resolved.ok) {
    const signIn: CloneSignInResolution = {
      credential: null,
      credentialLabel: null,
      missingHint: resolved.message,
    }
    return signIn
  }
  const { credential } = resolved
  const cli = sourceControlCliForProvider(repository.provider)
  const label =
    credential.source === 'settings'
      ? `the token saved in Settings for ${repository.host}`
      : credential.source === 'environment'
        ? `the ${credential.environmentVariable ?? 'environment'} token`
        : credential.account !== null
          ? `${cli} account ${credential.account}`
          : `${cli} sign-in`
  const signIn: CloneSignInResolution = {
    credential: { host: credential.host, token: Redacted.value(credential.token) },
    credentialLabel: label,
    missingHint: null,
  }
  return signIn
}

const FOLDER_EXISTS_PATTERN = /already exists and is not an empty directory/iu
const SIGNED_OUT_PATTERN =
  /authentication failed|could not read username|terminal prompts disabled|invalid username or (?:password|token)|http basic:\s*access denied|\b401\b/iu
const NO_ACCESS_PATTERN =
  /repository not found|permission to .* denied|not authorized|access denied|\b403\b|\b404\b/iu
const NETWORK_PATTERN =
  /could not resolve host|failed to connect|connection timed out|connection reset|unable to access|ssl|network is unreachable/iu

function signInFixSentence(
  repository: SourceControlRepositoryIdentity,
  signIn: CloneSignInResolution,
) {
  if (signIn.missingHint !== null) return signIn.missingHint
  const providerName = SOURCE_CONTROL_PROVIDER_NAMES[repository.provider]
  const cli = sourceControlCliForProvider(repository.provider)
  if (repository.provider === 'gitlab') {
    return `Sign in with \`${cli} auth login --hostname ${repository.host}\` or configure Git credentials for ${repository.host}, then try again.`
  }
  return `Check your ${providerName} token in Settings > Connections > Source control or sign in with \`${cli} auth login\`, then try again.`
}

function cloneFailure(code: RepositoryCloneErrorCode, message: string) {
  const result: RepositoryCloneResult = { ok: false, code, message }
  return result
}

/** Classifies a failed `git clone` into a user-readable error code and redacted message. */
export function classifyCloneFailure(input: {
  readonly repository: SourceControlRepositoryIdentity
  readonly signIn: CloneSignInResolution
  readonly result: GitExecResult
  readonly stderrTail: string
  readonly cancelled: boolean
}) {
  if (input.cancelled || input.result.aborted === true) {
    return cloneFailure('cancelled', 'Clone cancelled.')
  }
  const secret = input.signIn.credential?.token ?? null
  const combined = redactCloneSecret(
    input.stderrTail.length > 0 ? input.stderrTail : input.result.stderr,
    secret,
  )
  if (FOLDER_EXISTS_PATTERN.test(combined)) {
    return cloneFailure(
      'folder-exists',
      'This folder already exists and is not empty. Choose another folder or name.',
    )
  }
  if (SIGNED_OUT_PATTERN.test(combined)) {
    const used = input.signIn.credentialLabel ? ` (using ${input.signIn.credentialLabel})` : ''
    return cloneFailure(
      'signed-out',
      `Could not authenticate with ${input.repository.host}${used}. ${signInFixSentence(input.repository, input.signIn)}`,
    )
  }
  if (NO_ACCESS_PATTERN.test(combined)) {
    const used = input.signIn.credentialLabel ? ` using ${input.signIn.credentialLabel}` : ''
    return cloneFailure(
      'no-access',
      `Could not access ${input.repository.owner}/${input.repository.repository} on ${input.repository.host}${used}. ${signInFixSentence(input.repository, input.signIn)}`,
    )
  }
  if (input.result.timedOut === true || NETWORK_PATTERN.test(combined)) {
    return cloneFailure(
      'network',
      `Could not reach ${input.repository.host} to clone ${input.repository.owner}/${input.repository.repository}. Check your network connection and try again.`,
    )
  }
  const lastLine = combined
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1)
  return cloneFailure(
    'unknown',
    lastLine
      ? `Could not clone ${input.repository.owner}/${input.repository.repository}: ${lastLine}`
      : `Could not clone ${input.repository.owner}/${input.repository.repository}. Try again.`,
  )
}
