import type { RepositoryPath, SessionId, WorkingPath } from './brand'
import type { GitStatusRead } from './git-status-read'
import type {
  ChangeRequestCheckoutResult,
  ChangeRequestListResult,
  ChangeRequestMergeCandidateResult,
  ChangeRequestPanelResult,
  ChangeRequestPreflightPayload,
  ChangeRequestPreflightResult,
  GitBranchCheckoutPayload,
  GitBranchCreatePayload,
  GitBranchListResult,
  GitBranchMutationResult,
  GitBranchValidationResult,
  GitCommitPayload,
  GitCommitResult,
  GitDiffResult,
  GitRevertAllCandidate,
  GitRunStackedActionOptions,
  GitRunStackedActionResult,
  GitStackedActionPlan,
  GitStackedActionRunConfirmedResult,
  GitWorkingTreeMutatePayload,
  GitWorkingTreeMutationResult,
  GitWorktreeCreatePayload,
  GitWorktreeListResult,
  GitWorktreeMutationResult,
  GitWorktreeRemovePayload,
  LocalVcsStatusResult,
  MergeChangeRequestPayload,
  MergeChangeRequestResult,
  RemoteVcsStatusResult,
  SessionGitOutputsPayload,
  SessionGitOutputsRecording,
  SessionGitWorkingPathVerification,
  SessionWorktreeCheck,
} from './git'
import type {
  RepositoryPublishHostOperation,
  RepositoryPublishHostOperationResult,
  RepositoryPublishWindowOperation,
  RepositoryPublishWindowOperationResult,
} from './repository-publish'
import type {
  ChangeRequestOpenDestinationResolution,
  SourceControlConfigureRequest,
  SourceControlConfigureResult,
  SourceControlHostTokenRemoval,
  SourceControlHostTokenSave,
  SourceControlHostsOverview,
  SourceControlSettingsPatch,
} from './source-control'

/**
 * How a selected change request should be adopted.
 *
 * `checkout` switches the repository's checkout to the change-request branch. That is only what
 * the user wants when the opened checkout is also the tree the session runs in.
 *
 * `fetch` makes the ref available locally without touching any working tree. A worktree-mode
 * session only needs the ref as a base for its own tree, and switching the user's checkout as a
 * side effect was the "surface targets the wrong tree" defect ADR 0016 exists to prevent.
 */
export type ChangeRequestAdoption = 'checkout' | 'fetch'

/**
 * Git source-control invoke channels split out of ipc-invoke-integrations to
 * keep each channel-map module under the line cap.
 *
 * Change requests are repository-level: their refs live in the repository shared by every linked
 * worktree, so these channels take a `RepositoryPath` rather than a session's `WorkingPath`.
 */
export interface IpcGitInvokeChannelMap {
  'git:status': {
    args: [workingPath: WorkingPath]
    return: GitStatusRead
  }
  'git:commit': {
    args: [workingPath: WorkingPath, payload: GitCommitPayload]
    return: GitCommitResult
  }
  'git:diff': {
    args: [workingPath: WorkingPath]
    return: GitDiffResult
  }
  'git:branch-diff': {
    args: [workingPath: WorkingPath, baseRef: string]
    return: GitDiffResult
  }
  /** Combined branch + working-tree diff relative to merge-base with baseRef (or default branch). */
  'git:all-diff': {
    args: [workingPath: WorkingPath, baseRef: string]
    return: GitDiffResult
  }
  'git:working-tree:stage-all': {
    args: [workingPath: WorkingPath]
    return: GitWorkingTreeMutationResult
  }
  'git:working-tree:mutate': {
    args: [workingPath: WorkingPath, payload: GitWorkingTreeMutatePayload]
    return: GitWorkingTreeMutationResult
  }
  'git:working-tree:revert-all': {
    args: [workingPath: WorkingPath]
    return: GitWorkingTreeMutationResult
  }
  /** Host-side read the window confirms before `revert-all-confirmed` (ADR 0079). */
  'git:working-tree:revert-all-candidate': {
    args: [workingPath: WorkingPath]
    return: GitRevertAllCandidate
  }
  /** Host-side revert after the window's confirmation, refused if the tree changed since. */
  'git:working-tree:revert-all-confirmed': {
    args: [workingPath: WorkingPath, fingerprint: string | null]
    return: GitWorkingTreeMutationResult
  }
  'git:branches:list': {
    args: [repositoryPath: RepositoryPath]
    return: GitBranchListResult
  }
  'git:branches:checkout': {
    args: [workingPath: WorkingPath, payload: GitBranchCheckoutPayload]
    return: GitBranchMutationResult
  }
  'git:branches:create': {
    args: [workingPath: WorkingPath, payload: GitBranchCreatePayload]
    return: GitBranchMutationResult
  }
  'git:branches:validate-name': {
    args: [workingPath: WorkingPath, name: string]
    return: GitBranchValidationResult
  }
  'git:worktrees:list': {
    args: [repositoryPath: RepositoryPath]
    return: GitWorktreeListResult
  }
  'git:worktrees:create': {
    args: [repositoryPath: RepositoryPath, payload: GitWorktreeCreatePayload]
    return: GitWorktreeMutationResult
  }
  'git:worktrees:remove': {
    args: [repositoryPath: RepositoryPath, payload: GitWorktreeRemovePayload]
    return: GitWorktreeMutationResult
  }
  'git:worktrees:check': {
    args: [worktreePath: string | null]
    return: SessionWorktreeCheck
  }
  'git:vcs-status:local': {
    args: [workingPath: WorkingPath]
    return: LocalVcsStatusResult
  }
  'git:vcs-status:remote': {
    args: [workingPath: WorkingPath]
    return: RemoteVcsStatusResult
  }
  'git:stacked-action:run': {
    args: [workingPath: WorkingPath, options: GitRunStackedActionOptions]
    return: GitRunStackedActionResult
  }
  'git:stacked-action:cancel': {
    args: [operationId: string]
    return: boolean
  }
  /** Host-side plan the window confirms before `run-confirmed` (ADR 0012, ADR 0079). */
  'git:stacked-action:plan': {
    args: [workingPath: WorkingPath, options: GitRunStackedActionOptions]
    return: GitStackedActionPlan
  }
  /**
   * Host-side run after the window's confirmation. `options.operationId` is the Host's id for it,
   * which keys cancellation and progress.
   */
  'git:stacked-action:run-confirmed': {
    args: [
      workingPath: WorkingPath,
      options: GitRunStackedActionOptions,
      confirmedTargetIdentity: string | null,
    ]
    return: GitStackedActionRunConfirmedResult
  }
  'git:change-request:preflight': {
    args: [workingPath: WorkingPath, payload: ChangeRequestPreflightPayload]
    return: ChangeRequestPreflightResult
  }
  'git:change-request:list': {
    args: [repositoryPath: RepositoryPath]
    return: ChangeRequestListResult
  }
  'git:change-request:checkout': {
    args: [repositoryPath: RepositoryPath, reference: string, adoption: ChangeRequestAdoption]
    return: ChangeRequestCheckoutResult
  }
  'git:change-request:panel': {
    args: [sessionId: SessionId, workingPath: WorkingPath, requestUrl: string]
    return: ChangeRequestPanelResult
  }
  'git:change-request:merge': {
    args: [sessionId: SessionId, workingPath: WorkingPath, payload: MergeChangeRequestPayload]
    return: MergeChangeRequestResult
  }
  /** Host-side merge validation the window confirms before `merge-confirmed` (ADR 0048). */
  'git:change-request:merge-candidate': {
    args: [sessionId: SessionId, workingPath: WorkingPath, payload: MergeChangeRequestPayload]
    return: ChangeRequestMergeCandidateResult
  }
  /** Host-side revalidation and merge after the window's confirmation. */
  'git:change-request:merge-confirmed': {
    args: [sessionId: SessionId, workingPath: WorkingPath, payload: MergeChangeRequestPayload]
    return: MergeChangeRequestResult
  }
  /** Whether a working path belongs to a Session, answered by the Session Host. */
  'git:session:verify-working-path': {
    args: [sessionId: SessionId, workingPath: WorkingPath]
    return: SessionGitWorkingPathVerification
  }
  /** Record a Session-scoped commit or change request as Session Outputs in the Session Host. */
  'git:session:record-outputs': {
    args: [sessionId: SessionId, outputs: SessionGitOutputsPayload]
    return: SessionGitOutputsRecording
  }
  'source-control:hosts': {
    args: []
    return: SourceControlHostsOverview
  }
  'source-control:open-destination': {
    args: [projectPath: string | null]
    return: ChangeRequestOpenDestinationResolution
  }
  /** Host-only: apply an atomic source-control Settings patch in the process that owns them. */
  'source-control:patch-settings': {
    args: [patch: SourceControlSettingsPatch]
    return: { readonly ok: true } | { readonly ok: false; readonly error: string }
  }
  /** Drop cached VCS status for a working path so the next read asks the CLI again. */
  'source-control:refresh-status': {
    args: [workingPath: string]
    return: undefined
  }
  'source-control:configure': {
    args: [request: SourceControlConfigureRequest]
    return: SourceControlConfigureResult
  }
  /** Save or replace the token saved in Settings for a host (ADR 0098); it never comes back. */
  'source-control:save-host-token': {
    args: [request: SourceControlHostTokenSave]
    return: SourceControlConfigureResult
  }
  'source-control:remove-host-token': {
    args: [request: SourceControlHostTokenRemoval]
    return: SourceControlConfigureResult
  }
  /**
   * Window-facing repository publish channel (#702 story 68). Main process intercepts `publish`
   * to run Host `prepare`, display a native confirmation dialog, and only then invoke Host
   * `confirm` on `source-control:repository-publish`.
   */
  'source-control:publish-repository': {
    args: [operation: RepositoryPublishWindowOperation]
    return: RepositoryPublishWindowOperationResult
  }
  /** Host-only repository publish channel (revision 46): `inspect`, `prepare`, and `confirm`. */
  'source-control:repository-publish': {
    args: [operation: RepositoryPublishHostOperation]
    return: RepositoryPublishHostOperationResult
  }
}
