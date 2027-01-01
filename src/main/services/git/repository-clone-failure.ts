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

interface CloneFailureWording {
  readonly host: string
  readonly displayName: string
  readonly signedOutSuffix: string
  readonly noAccessSuffix: string
  readonly signedOutPattern: RegExp
}

/** The classification both provider and plain-git clones share, with each one's wording. */
function classifyCloneOutput(
  input: {
    readonly result: GitExecResult
    readonly stderrTail: string
    readonly cancelled: boolean
    readonly secret: string | null
  },
  wording: CloneFailureWording,
) {
  if (input.cancelled || input.result.aborted === true) {
    return cloneFailure('cancelled', 'Clone cancelled.')
  }
  const combined = redactCloneSecret(
    input.stderrTail.length > 0 ? input.stderrTail : input.result.stderr,
    input.secret,
  )
  const { host, displayName } = wording
  if (FOLDER_EXISTS_PATTERN.test(combined)) {
    return cloneFailure(
      'folder-exists',
      'This folder already exists and is not empty. Choose another folder or name.',
    )
  }
  if (wording.signedOutPattern.test(combined)) {
    return cloneFailure(
      'signed-out',
      `Could not authenticate with ${host}${wording.signedOutSuffix}`,
    )
  }
  if (NO_ACCESS_PATTERN.test(combined)) {
    return cloneFailure(
      'no-access',
      `Could not access ${displayName} on ${host}${wording.noAccessSuffix}`,
    )
  }
  if (input.result.timedOut === true || NETWORK_PATTERN.test(combined)) {
    return cloneFailure(
      'network',
      `Could not reach ${host} to clone ${displayName}. Check your network connection and try again.`,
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
      ? `Could not clone ${displayName}: ${lastLine}`
      : `Could not clone ${displayName}. Try again.`,
  )
}

/** Classifies a failed `git clone` into a user-readable error code and redacted message. */
export function classifyCloneFailure(input: {
  readonly repository: SourceControlRepositoryIdentity
  readonly signIn: CloneSignInResolution
  readonly result: GitExecResult
  readonly stderrTail: string
  readonly cancelled: boolean
}) {
  const { repository, signIn } = input
  const fix = signInFixSentence(repository, signIn)
  return classifyCloneOutput(
    { ...input, secret: signIn.credential?.token ?? null },
    {
      host: repository.host,
      displayName: `${repository.owner}/${repository.repository}`,
      signedOutSuffix: `${signIn.credentialLabel ? ` (using ${signIn.credentialLabel})` : ''}. ${fix}`,
      noAccessSuffix: `${signIn.credentialLabel ? ` using ${signIn.credentialLabel}` : ''}. ${fix}`,
      signedOutPattern: SIGNED_OUT_PATTERN,
    },
  )
}

const SSH_SIGNED_OUT_PATTERN = new RegExp(
  `${SIGNED_OUT_PATTERN.source}|permission denied \\(publickey|host key verification failed|could not read from remote repository`,
  'iu',
)

/** Classifies a failed plain-git URL clone (SSH or unknown HTTPS host) into a redacted message. */
export function classifyUrlCloneFailure(input: {
  readonly host: string
  readonly displayName: string
  readonly transport: 'https' | 'ssh'
  readonly result: GitExecResult
  readonly stderrTail: string
  readonly cancelled: boolean
}) {
  const ssh = input.transport === 'ssh'
  const advice = ssh
    ? `Check your SSH key, ssh-agent, and known_hosts for ${input.host}, then try again.`
    : `Check your Git credentials for ${input.host}, then try again.`
  return classifyCloneOutput(
    { ...input, secret: null },
    {
      host: input.host,
      displayName: input.displayName,
      signedOutSuffix: `. ${advice}`,
      noAccessSuffix: '. Check that the repository exists and you have access, then try again.',
      signedOutPattern: ssh ? SSH_SIGNED_OUT_PATTERN : SIGNED_OUT_PATTERN,
    },
  )
}
