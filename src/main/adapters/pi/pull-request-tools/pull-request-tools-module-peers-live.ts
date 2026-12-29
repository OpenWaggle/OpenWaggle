import { match, matchBy } from '@openwaggle/ts-match'
import { parseJsonUnknown, safeDecodeUnknown, Schema, SchemaCheck } from '@shared/schema'
import { linkedChangeRequestTargetSchema } from '@shared/schemas/linked-change-request'
import { linkedIssueTargetSchema } from '@shared/schemas/linked-issue'
import { sourceControlConfigureRequestSchema } from '@shared/schemas/source-control'
import { jsonObjectSchema, storedAuthorizationGrantSchema } from '@shared/schemas/validation'
import { boundGeneratedSessionTitle } from '@shared/session-title'
import {
  authorizationScopeKeysMatch,
  findMatchingGrant,
  isAgentAuthorizationCapability,
  isMachineOnlyAuthorizationRequester,
  ISSUE_REQUESTER_ID,
  PULL_REQUEST_REQUESTER_ID,
} from '@shared/types/agent-authorization-grants'
import { SessionId } from '@shared/types/brand'
import { SOURCE_CONTROL_PROVIDER_NAMES } from '@shared/types/change-request'
import { CONFIRMED_CHANGE_REQUEST_WRITES } from '@shared/types/change-request-write'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import {
  sourceControlCliForProvider,
  sourceControlHostKey,
  sourceControlRepositoryKey,
  sourceControlSignInCommand,
} from '@shared/types/source-control'
import { isKnownIssueHost, parseIssueUrl } from '@shared/utils/issue-url'
import {
  answeredByGitHub,
  changeRequestWebUrl,
  foldsNameCase,
  linkedChangeRequestIdentityOf,
  linkedChangeRequestKey,
  parseChangeRequestUrl,
  sourceControlHostName,
} from '@shared/utils/change-request-url'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import * as utf8ByteLength from '@shared/utils/utf8-byte-length'
import { SESSION_WORKTREE_BRANCH_PREFIX } from '@shared/utils/worktree'
import * as Clock from 'effect/Clock'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { Check, Errors } from 'typebox/value'
import { runHostEffect } from '../../../application/host-effect-runner'
import {
  invalidHostUiInput,
  requireHostUiArgCount,
  TWO_ARGUMENTS,
} from '../../../application/host-ui-operation-validation'
import { decodeSessionOperationArgument } from '../../../application/host-ui-session-operation-validation'
import { linkChangeRequest } from '../../../application/linked-change-requests'
import { linkIssue } from '../../../application/linked-issues'
import { dispatchNestedLocalSessionCommand } from '../../../application/local-session-nested-command'
import { createLogger } from '../../../logger'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import { planChangeRequestFetch } from '../../../services/git/change-request-refs'
import {
  boundGitMutation,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
} from '../../../services/git/git-mutation-bounds'
import { gitHostCredentialEnvironment } from '../../../services/git/git-host-credential'
import { runWithGitNetworkLock, withGitMutationLock } from '../../../services/git/mutation-lock'
import {
  gitSignInFor,
  resolveSourceControlRepository,
} from '../../../services/source-control/change-request-provider'
import { issueTrackerService } from '../../../services/source-control/issue-tracker-service-runtime'
import { createLiveSourceControlResolutionDeps } from '../../../services/source-control/live-resolution-deps'
import { connectedChangeRequestHosts } from '../../../services/source-control/source-control-hosts-list'
import { mergeRefusal } from '../../../services/source-control/session-change-request-merge'
import { resolveSourceControlRemotes } from '../../../services/source-control/source-control-remote-resolution'
import { sourceControlSettingsAccess } from '../../../services/source-control/source-control-runtime'
import {
  resolutionPreferences,
  settingsGitHubHostTest,
} from '../../../services/source-control/source-control-settings-access'
import {
  CHANGE_REQUEST_LIST_CACHE_FILE,
  changeRequestCredentialEpoch,
  changeRequestListCacheDirectory,
  changeRequestProjectPaths,
  publishChangeRequestSessionUpdated,
  registerChangeRequestSnapshotInvalidator,
} from '../../../session-host/change-request-page-sources'
import { isGitRepository, networkGitOptions, runGit } from '../../git/run-git'
import { isSameFolder } from '../../git/worktree-failures'
import { branchWorktreeHolder } from '../../git/worktree-git'
import { sha256 } from '../../platform/hashing'
import {
  fileTextIfPresent,
  removeFileIfPresent,
  writeFileAtomically,
} from '../../platform-file-access'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../../source-control/github-change-requests/github-change-requests-module'
import { repositoryError } from '../../sqlite-change-request-watch-rows'
import { decodeSqlRows, sqliteIntegerSchema } from '../../sqlite-row-schema'
import { getOpenWaggleAuthorize } from '../agent-kernel/openwaggle-authorize-channel'
import { ISSUE_TOOL_PARAMETERS } from '../issue-tools/issue-tools-parameters'
import * as redaction from '../source-control-tool-redaction'
import type { PullRequestToolsPeers } from './pull-request-tools-module-file'
import { PULL_REQUEST_TOOL_PARAMETERS } from './pull-request-tools-parameters'

/** Set by the build (`main-lazy-module-define.ts`): true in the standalone commands' bundle. */
declare const __OW_STANDALONE_COMMANDS__: boolean | undefined

/**
 * Work on this creates its Session through the Local Session dispatcher, whose Host UI graph a
 * standalone command's bundle (`cli-main.js`) leaves out, about 430 KB: such a command never
 * serves a window, so it hands nothing over for it, nor Work on this's Git sign-in.
 */
const STANDALONE = typeof __OW_STANDALONE_COMMANDS__ !== 'undefined' && __OW_STANDALONE_COMMANDS__
const SESSION_COMMANDS = STANDALONE ? {} : { dispatchNestedLocalSessionCommand }
/** What only Work on this reads: its Git sign-in. */
const WORK_ON_SIGN_IN = STANDALONE ? {} : { gitSignInFor }

/**
 * The main bundle's modules the emitted pull request tools' module imports, handed over when it
 * loads (pull-request-tools-module-file.ts), each with only the members the module reads.
 */
export const PULL_REQUEST_TOOLS_PEERS: PullRequestToolsPeers = {
  'src/main/adapters/git/run-git.ts': { isGitRepository, networkGitOptions, runGit },
  'src/main/adapters/git/worktree-failures.ts': { isSameFolder },
  'src/main/adapters/git/worktree-git.ts': { branchWorktreeHolder },
  'src/main/adapters/pi/agent-kernel/openwaggle-authorize-channel.ts': { getOpenWaggleAuthorize },
  'src/main/adapters/pi/issue-tools/issue-tools-parameters.ts': { ISSUE_TOOL_PARAMETERS },
  'src/main/adapters/pi/pull-request-tools/pull-request-tools-parameters.ts': {
    PULL_REQUEST_TOOL_PARAMETERS,
  },
  'src/main/adapters/pi/source-control-tool-redaction.ts': redaction,
  'src/main/adapters/platform-file-access.ts': {
    fileTextIfPresent,
    removeFileIfPresent,
    writeFileAtomically,
  },
  'src/main/adapters/platform/hashing.ts': { sha256 },
  'src/main/adapters/source-control/github-change-requests/github-change-requests-module.ts': {
    GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
  },
  'src/main/adapters/sqlite-change-request-watch-rows.ts': { repositoryError },
  'src/main/adapters/sqlite-row-schema.ts': { decodeSqlRows, sqliteIntegerSchema },
  'src/main/application/host-effect-runner.ts': { runHostEffect },
  'src/main/application/host-ui-operation-validation.ts': {
    invalidHostUiInput,
    requireHostUiArgCount,
    TWO_ARGUMENTS,
  },
  'src/main/application/host-ui-session-operation-validation.ts': {
    decodeSessionOperationArgument,
  },
  'src/main/application/linked-change-requests.ts': { linkChangeRequest },
  'src/main/application/linked-issues.ts': { linkIssue },
  'src/main/application/local-session-nested-command.ts': SESSION_COMMANDS,
  'src/main/logger.ts': { createLogger },
  'src/main/platform/platform-services.ts': { platformPath, runPlatformEffect },
  'src/main/services/git/change-request-refs.ts': { planChangeRequestFetch },
  'src/main/services/git/git-host-credential.ts': { gitHostCredentialEnvironment },
  'src/main/services/git/git-mutation-bounds.ts': {
    boundGitMutation,
    GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
    GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
  },
  'src/main/services/git/mutation-lock.ts': { runWithGitNetworkLock, withGitMutationLock },
  'src/main/services/source-control/change-request-provider.ts': {
    ...WORK_ON_SIGN_IN,
    resolveSourceControlRepository,
  },
  'src/main/services/source-control/issue-tracker-service-runtime.ts': { issueTrackerService },
  'src/main/services/source-control/live-resolution-deps.ts': {
    createLiveSourceControlResolutionDeps,
  },
  'src/main/services/source-control/session-change-request-merge.ts': { mergeRefusal },
  'src/main/services/source-control/source-control-hosts-list.ts': { connectedChangeRequestHosts },
  'src/main/services/source-control/source-control-remote-resolution.ts': {
    resolveSourceControlRemotes,
  },
  'src/main/services/source-control/source-control-runtime.ts': { sourceControlSettingsAccess },
  'src/main/services/source-control/source-control-settings-access.ts': {
    resolutionPreferences,
    settingsGitHubHostTest,
  },
  'src/main/session-host/change-request-page-sources.ts': {
    CHANGE_REQUEST_LIST_CACHE_FILE,
    changeRequestCredentialEpoch,
    changeRequestListCacheDirectory,
    changeRequestProjectPaths,
    publishChangeRequestSessionUpdated,
    registerChangeRequestSnapshotInvalidator,
  },
  'src/shared/schema.ts': {
    parseJsonUnknown,
    safeDecodeUnknown,
    Schema: {
      Array: Schema.Array,
      Boolean: Schema.Boolean,
      check: Schema.check,
      Literal: Schema.Literal,
      Literals: Schema.Literals,
      NullOr: Schema.NullOr,
      Number: Schema.Number,
      optionalKey: Schema.optionalKey,
      String: Schema.String,
      Struct: Schema.Struct,
      Union: Schema.Union,
    },
    SchemaCheck: {
      between: SchemaCheck.between,
      int: SchemaCheck.int,
      maxItems: SchemaCheck.maxItems,
      maxLength: SchemaCheck.maxLength,
      minLength: SchemaCheck.minLength,
      pattern: SchemaCheck.pattern,
      positive: SchemaCheck.positive,
    },
  },
  'src/shared/schemas/linked-change-request.ts': { linkedChangeRequestTargetSchema },
  'src/shared/schemas/linked-issue.ts': { linkedIssueTargetSchema },
  'src/shared/schemas/source-control.ts': { sourceControlConfigureRequestSchema },
  'src/shared/schemas/validation.ts': { jsonObjectSchema, storedAuthorizationGrantSchema },
  'src/shared/session-title.ts': { boundGeneratedSessionTitle },
  'src/shared/types/agent-authorization-grants.ts': {
    authorizationScopeKeysMatch,
    findMatchingGrant,
    isAgentAuthorizationCapability,
    isMachineOnlyAuthorizationRequester,
    ISSUE_REQUESTER_ID,
    PULL_REQUEST_REQUESTER_ID,
  },
  'src/shared/types/brand.ts': { SessionId },
  'src/shared/types/change-request.ts': { SOURCE_CONTROL_PROVIDER_NAMES },
  'src/shared/types/change-request-write.ts': { CONFIRMED_CHANGE_REQUEST_WRITES },
  'src/shared/types/session-lifecycle.ts': { SESSION_LIFECYCLE_CONTRACT_VERSION },
  'src/shared/types/source-control.ts': {
    sourceControlCliForProvider,
    sourceControlHostKey,
    sourceControlRepositoryKey,
    sourceControlSignInCommand,
  },
  'src/shared/utils/change-request-url.ts': {
    answeredByGitHub,
    changeRequestWebUrl,
    foldsNameCase,
    linkedChangeRequestIdentityOf,
    linkedChangeRequestKey,
    parseChangeRequestUrl,
    sourceControlHostName,
  },
  'src/shared/utils/issue-url.ts': { isKnownIssueHost, parseIssueUrl },
  'src/shared/utils/source-control-presentation.ts': { getChangeRequestTerminology },
  'src/shared/utils/utf8-byte-length.ts': utf8ByteLength,
  'src/shared/utils/worktree.ts': { SESSION_WORKTREE_BRANCH_PREFIX },
  '@openwaggle/ts-match': { match, matchBy },
  'effect/Clock': { currentTimeMillis: Clock.currentTimeMillis },
  'effect/Context': { Service: Context.Service },
  'effect/Effect': {
    andThen: Effect.andThen,
    as: Effect.as,
    catch: Effect.catch,
    ensuring: Effect.ensuring,
    fail: Effect.fail,
    flatMap: Effect.flatMap,
    gen: Effect.gen,
    map: Effect.map,
    mapError: Effect.mapError,
    promise: Effect.promise,
    provide: Effect.provide,
    succeed: Effect.succeed,
    suspend: Effect.suspend,
    sync: Effect.sync,
    tapError: Effect.tapError,
    uninterruptible: Effect.uninterruptible,
    void: Effect.void,
  },
  'effect/Layer': { effect: Layer.effect },
  'effect/sql/SqlClient': { SqlClient: SqlClient.SqlClient },
  'typebox/value': { Check, Errors },
}
