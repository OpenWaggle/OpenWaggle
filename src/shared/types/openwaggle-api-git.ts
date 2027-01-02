import type { OpenWaggleWorktreesApi } from './openwaggle-api-worktrees'
import type { IpcEventMethod, IpcInvokeMethod } from './ipc-api-methods'

/** Git, source control, and the worktrees Settings manages (OpenWaggleWorktreesApi). */
export interface OpenWaggleGitApi extends OpenWaggleWorktreesApi {
  onGitWorkingTreeChanged: IpcEventMethod<'git:working-tree-changed'>
  onGitStackedActionProgress: IpcEventMethod<'git:stacked-action:progress'>
  getGitStatus: IpcInvokeMethod<'git:status'>
  commitGit: IpcInvokeMethod<'git:commit'>
  getGitDiff: IpcInvokeMethod<'git:diff'>
  getGitBranchDiff: IpcInvokeMethod<'git:branch-diff'>
  getGitAllChangesDiff: IpcInvokeMethod<'git:all-diff'>
  stageAllGitChanges: IpcInvokeMethod<'git:working-tree:stage-all'>
  revertAllGitChanges: IpcInvokeMethod<'git:working-tree:revert-all'>
  mutateGitWorkingTree: IpcInvokeMethod<'git:working-tree:mutate'>
  listGitBranches: IpcInvokeMethod<'git:branches:list'>
  checkoutGitBranch: IpcInvokeMethod<'git:branches:checkout'>
  createGitBranch: IpcInvokeMethod<'git:branches:create'>
  validateGitBranchName: IpcInvokeMethod<'git:branches:validate-name'>
  checkSessionWorktree: IpcInvokeMethod<'git:worktrees:check'>
  listGitWorktrees: IpcInvokeMethod<'git:worktrees:list'>
  createGitWorktree: IpcInvokeMethod<'git:worktrees:create'>
  removeGitWorktree: IpcInvokeMethod<'git:worktrees:remove'>
  getLocalVcsStatus: IpcInvokeMethod<'git:vcs-status:local'>
  getRemoteVcsStatus: IpcInvokeMethod<'git:vcs-status:remote'>
  runStackedGitAction: IpcInvokeMethod<'git:stacked-action:run'>
  cancelStackedGitAction: IpcInvokeMethod<'git:stacked-action:cancel'>
  preflightChangeRequest: IpcInvokeMethod<'git:change-request:preflight'>
  listChangeRequests: IpcInvokeMethod<'git:change-request:list'>
  checkoutChangeRequest: IpcInvokeMethod<'git:change-request:checkout'>
  getChangeRequestPanel: IpcInvokeMethod<'git:change-request:panel'>
  mergeChangeRequest: IpcInvokeMethod<'git:change-request:merge'>
  /** Source control hosts OpenWaggle knows, with CLI install and Provider account state. */
  getSourceControlHosts: IpcInvokeMethod<'source-control:hosts'>
  /** The effective Change request open destination for a project (or user-wide for null). */
  getChangeRequestOpenDestination: IpcInvokeMethod<'source-control:open-destination'>
  configureSourceControl: IpcInvokeMethod<'source-control:configure'>
  /** Save or replace a host's token in the Session Host; the token is never read back. */
  saveSourceControlHostToken: IpcInvokeMethod<'source-control:save-host-token'>
  removeSourceControlHostToken: IpcInvokeMethod<'source-control:remove-host-token'>
  /** Forget cached VCS status for a working path, e.g. after a CLI sign-in finishes. */
  refreshSourceControlStatus: IpcInvokeMethod<'source-control:refresh-status'>
  /** Inspect or publish a local Git repository to a connected source-control host (#702 story 68). */
  publishRepository: IpcInvokeMethod<'source-control:publish-repository'>
}
