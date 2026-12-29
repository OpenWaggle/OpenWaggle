import { Schema, SchemaCheck } from '@shared/schema'
import type { SourceControlConfigureRequest } from '@shared/types/source-control'
import * as Effect from 'effect/Effect'
import { bumpChangeRequestCredentialEpoch } from '../../session-host/change-request-page-sources'
import { invalidateVcsStatus } from '../git/vcs-status-cache'
import { tanstackSourceTokenLogin } from './change-request-provider-runtime'
import { changeRequestService, githubTokenLogin } from './change-request-service-runtime'
import { issueTrackerService } from './issue-tracker-service-runtime'
import {
  type HostCredentialOverviewDeps,
  LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
  removeSourceControlHostTokenOperation,
  saveSourceControlHostTokenOperation,
} from './provider-credential-host'
import { forgetRemoteRefProbes } from './live-resolution-deps'
import { type ProviderTokenLogin, tokenLoginFor } from './provider-token-login'
import {
  checkedTokenRefusal,
  isDecidedProviderHost,
  type ProviderTokenLogins,
} from './provider-token-check'
import {
  configureSourceControl,
  resolveChangeRequestOpenDestination,
} from './source-control-configuration'
import { listSourceControlHosts, type TokenAccounts } from './source-control-hosts-list'
import { sourceControlSettingsAccess } from './source-control-runtime'

/* Settings, the Session Summary and the inspector read and change source control here (ADR 0048). */

const MAX_PATH_LENGTH = 4096

export const sourceControlPathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_PATH_LENGTH)),
)

export const sourceControlProjectPathSchema = Schema.NullOr(sourceControlPathSchema)

/** The providers whose tokens the Host asks about: GitHub's viewer and TanStack Source's user. */
const TOKEN_LOGINS: ProviderTokenLogins = {
  github: githubTokenLogin,
  'tanstack-source': tanstackSourceTokenLogin,
}

/** Each provider's account lookup through the Host's shared login cache. */
function cachedTokenAccount(tokenLogin: ProviderTokenLogin) {
  return (host: string, token: string) => tokenLoginFor(host, token, tokenLogin)
}

const TOKEN_ACCOUNTS: TokenAccounts = {
  github: cachedTokenAccount(githubTokenLogin),
  'tanstack-source': cachedTokenAccount(tanstackSourceTokenLogin),
}

/** Saving a GitHub or TanStack Source token in Settings checks it with its host first (ADR 0098). */
function settingsCredentialDeps() {
  const deps: HostCredentialOverviewDeps = {
    ...LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
    checkToken: checkedTokenRefusal(TOKEN_LOGINS, (provider, host) =>
      isDecidedProviderHost(sourceControlSettingsAccess(), provider, host),
    ),
  }
  return deps
}

/**
 * Settings' host list, with the account each saved or environment GitHub token signs in as. The
 * Host asks GitHub once per token and keeps the answer (a refusal for 5 minutes), so a list read
 * when Settings shows the section costs one viewer request per token the Host has not heard named.
 */
export function readSourceControlHosts() {
  return Effect.promise(() =>
    listSourceControlHosts(
      sourceControlSettingsAccess(),
      {},
      LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
      TOKEN_ACCOUNTS,
    ),
  )
}

/**
 * Cached viewers, permissions and host-wide lists are keyed without the account, so a change of
 * a host's credential drops everything the change-request service holds, and the cached status
 * that may still say "not signed in".
 */
function forgettingChangeRequests<A extends { readonly ok: boolean }, E, R>(
  operation: Effect.Effect<A, E, R>,
) {
  return operation.pipe(
    Effect.tap((result) =>
      Effect.sync(() => {
        if (!result.ok) return
        bumpChangeRequestCredentialEpoch()
        changeRequestService().invalidateAll()
        issueTrackerService().invalidateAll()
        invalidateVcsStatus()
      }),
    ),
  )
}

/** Saves a host's token once GitHub accepts it, then forgets what the old credential read. */
export function saveSourceControlHostToken(input: unknown) {
  return forgettingChangeRequests(
    saveSourceControlHostTokenOperation(input, settingsCredentialDeps()),
  )
}

export function removeSourceControlHostToken(input: unknown) {
  return forgettingChangeRequests(removeSourceControlHostTokenOperation(input))
}

export function readChangeRequestOpenDestination(projectPath: string | null) {
  return Effect.promise(() =>
    resolveChangeRequestOpenDestination(projectPath, sourceControlSettingsAccess()),
  )
}

/** After a CLI sign-in the next status must ask the CLI and the remote again. */
export function refreshSourceControlStatus(workingPath: string) {
  return Effect.sync(() => {
    forgetRemoteRefProbes()
    bumpChangeRequestCredentialEpoch()
    changeRequestService().invalidateAll()
    issueTrackerService().invalidateAll()
    invalidateVcsStatus(workingPath)
    return undefined
  })
}

/**
 * Saves a provider choice, then drops every VCS status, so it finishes even when the desktop app
 * that asked goes away: a saved choice under an old status would show the old provider.
 */
export function configureSourceControlOperation(request: SourceControlConfigureRequest) {
  return Effect.gen(function* () {
    const result = yield* Effect.promise(() =>
      configureSourceControl(request, sourceControlSettingsAccess()),
    )
    // Provider choices and declarations change what every status shows, and a repository's
    // account choice changes which credential the change-request service reads with.
    if (result.ok) {
      bumpChangeRequestCredentialEpoch()
      invalidateVcsStatus()
      changeRequestService().invalidateAll()
      issueTrackerService().invalidateAll()
    }
    return result
  }).pipe(Effect.uninterruptible)
}
