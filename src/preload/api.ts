import type { OpenWaggleApi } from '@shared/types/ipc'
import { agentDefinitionsApi } from './agent-definitions-api'
import { attachmentApi } from './attachment-api'
import { browserPreviewApi } from './browser-preview-api'
import { desktopNotificationsApi } from './desktop-notifications-api'
import { invoke, on, scopedInvoke, send } from './electron-transport'
import { linkedChangeRequestsApi } from './linked-change-requests-api'
import { linkedIssuesApi } from './linked-issues-api'
import { mcpApi } from './mcp-api'
import { onboardingApi } from './onboarding-api'
import { parallelWaggleApi } from './parallel-waggle-api'
import { providersApi } from './providers-api'
import { scheduledTasksApi } from './scheduled-tasks-api'
import { sessionCreationApi } from './session-creation-api'
import { sessionDataApi } from './session-data-api'
import { sessionPopOutApi } from './session-pop-out-api'
import { settingsApi } from './settings-api'
import { sourceControlApi } from './source-control-api'
import { startupApi } from './startup-api'
import { worktreesApi } from './worktrees-api'

const agent = scopedInvoke('agent:')
const app = scopedInvoke('app:')
const auth = scopedInvoke('auth:')
const extensions = scopedInvoke('extensions:')
const feedback = scopedInvoke('feedback:')
const git = scopedInvoke('git:')
const sessionResources = scopedInvoke('sessions:resources:')
const sessions = scopedInvoke('sessions:')
const syntaxThemes = scopedInvoke('syntax-themes:')
const terminal = scopedInvoke('terminal:')
const updater = scopedInvoke('updater:')
const workspaceFiles = scopedInvoke('workspace-files:')

/**
 * Typed API exposed to the renderer via contextBridge.
 * Every method maps to a specific IPC channel with strict types.
 */
export const api: OpenWaggleApi = {
  getCliShimStatus: invoke('cli-shim:get-status'),
  installCliShim: invoke('cli-shim:install'),
  removeCliShim: invoke('cli-shim:remove'),
  ...agentDefinitionsApi,
  manageAccessProfiles: invoke('access-profiles:manage'),
  mutateSessionControl: invoke('session-control:mutate'),
  querySessionControl: invoke('session-control:query'),
  adoptFollowUpEdit: invoke('session-control:adopt-follow-up-edit'),
  // Agent
  sendMessage: agent('send-message'),
  cancelAgent: agent('cancel'),
  respondAgentInteraction: agent('respond-interaction'),
  onAgentEvent: on('agent:event'),

  getAgentPhase: agent('get-phase'),
  setShownSessions: agent('set-shown-sessions'),
  getBackgroundRun: agent('get-background-run'),
  listActiveRuns: agent('list-active-runs'),
  getContextUsage: agent('get-context-usage'),
  listExtensionCommands: agent('list-extension-commands'),
  compactSession: agent('compact-session'),
  onRunCompleted: on('agent:run-completed'),
  onSessionResourcesInvalidated: on('sessions:resources-invalidated'),
  onAgentPhase: on('agent:phase'),
  onSessionHostEvent: on('session-host:event'),
  onSessionHostResyncRequired: on('session-host:resync-required'),
  onWorktreeLaunch: on('agent:worktree-launch'),

  ...settingsApi,
  ...sessionPopOutApi,
  ...mcpApi,
  listExtensionPackages: extensions('list-packages'),
  listExtensionContributions: extensions('list-contributions'),
  invokeExtension: extensions('invoke'),
  registerExtensionFrame: extensions('register-frame'),
  unregisterExtensionFrame: extensions('unregister-frame'),
  registerInlineVisualizationFrame: invoke('visualizations:register-frame'),
  unregisterInlineVisualizationFrame: invoke('visualizations:unregister-frame'),
  saveInlineVisualizationDownload: invoke('visualizations:save-download'),
  setExtensionEnabled: extensions('set-enabled'),
  setExtensionProjectDisabled: extensions('set-project-disabled'),
  installExtension: extensions('install'),
  updateExtensions: extensions('update'),
  uninstallExtension: extensions('uninstall'),
  getExtensionDirectory: extensions('directory'),
  selectExtensionInstallSource: extensions('select-install-source'),
  chooseExtensionFolder: extensions('choose-folder'),
  discoverDocs: invoke('docs:discover'),
  resolveDocsTopic: invoke('docs:resolve-topic'),

  ...providersApi,
  ...parallelWaggleApi,

  // Project
  selectProjectFolder: invoke('project:select-folder'),
  takeOpenProjectRequest: invoke('project:take-open-request'),
  onOpenProjectRequested: on('app:open-project-requested'),
  takeOpenSessionLinkRequest: app('take-open-session-link-request'),
  onOpenSessionLinkRequested: on('app:open-session-link-requested'),
  getProjectPreferences: invoke('project-config:get-preferences'),
  setProjectPreferences: invoke('project-config:set-preferences'),
  manageProjectActions: invoke('project-actions:manage'),
  removeProjectModel: invoke('project-config:remove-project-model'),
  listAuthorizationGrants: invoke('authorization-grants:list'),
  grantAuthorization: invoke('authorization-grants:grant'),
  revokeAuthorization: invoke('authorization-grants:revoke'),

  // Sessions
  activateSessionResourceOwner: send('sessions:resources:activate-owner'),
  listSessionsByIds: sessions('list-by-ids'),
  listSessionCatalogPage: sessions('list-page'),
  listSessionProjectPage: sessions('list-projects'),
  listProjectUse: sessions('project-use'),
  listHiveSessionCatalogPage: sessions('list-hive-page'),
  listHiveTreeSessionCatalogPage: sessions('list-hive-tree-page'),
  listSessionPendingReports: sessions('list-pending-reports'),
  wakeSessionForPendingReports: sessions('wake-for-pending-reports'),
  getSessionDetail: sessions('get-detail'),
  dismissInterruptedSessionRun: sessions('dismiss-interrupted-run'),
  listSessionResources: sessionResources('list'),
  listSessionResourcePage: sessionResources('page'),
  getSessionResource: sessionResources('get'),
  locateSessionResourceImage: sessionResources('locate-image'),
  listSessionResourceNodePage: sessionResources('node-page'),
  listSessionResourcesByNodeIds: sessionResources('list-by-node-ids'),
  advanceSessionResourceBackfill: sessionResources('backfill'),
  readSessionResource: sessionResources('read'),
  readSessionResourceThumbnail: sessionResources('thumbnail'),
  copySessionResourceImage: sessionResources('copy-image'),
  prepareSessionResourceAttachment: sessionResources('prepare-attachment'),
  discardPreparedAttachment: invoke('attachments:discard'),
  retrySessionResource: sessionResources('retry'),
  recordSessionChangeRequest: sessionResources('record-change-request'),
  listTurnCheckpoints: sessions('turn-checkpoints:list'),
  getTurnDiffFiles: sessions('turn-diff-files:get'),
  getTurnDiff: sessions('turn-diff:get'),
  listPinnedSessions: sessions('pins:list'),
  pinSession: sessions('pins:pin'),
  unpinSession: sessions('pins:unpin'),
  movePinnedSession: sessions('pins:move'),
  ...sessionCreationApi,
  deleteSession: sessions('delete'),
  beginProjectRemoval: sessions('begin-project-removal'),
  archiveSession: sessions('archive'),
  unarchiveSession: sessions('unarchive'),
  updateSessionTitle: sessions('update-title'),
  regenerateSessionTitle: sessions('regenerate-title'),
  setSessionAuthorizationMode: sessions('set-authorization-mode'),
  setSessionModel: sessions('set-model'),
  setSessionThinkingLevel: sessions('set-thinking-level'),
  getDefaultThinkingLevel: sessions('get-default-thinking-level'),
  setDefaultThinkingLevel: sessions('set-default-thinking-level'),
  listArchivedSessionBranches: sessions('list-archived-branches'),
  queryArchivedItems: sessions('query-archived-items'),
  listArchivedItemRefs: sessions('list-archived-item-refs'),
  setArchivedItems: sessions('set-archived-items'),
  deleteArchivedSessions: sessions('delete-archived-sessions'),
  getSessionTree: sessions('get-tree'),
  getSessionWorkspace: sessions('get-workspace'),
  navigateSessionTree: sessions('navigate-tree'),
  renameSessionBranch: sessions('rename-branch'),
  archiveSessionBranch: sessions('archive-branch'),
  restoreSessionBranch: sessions('restore-branch'),
  updateSessionTreeUiState: sessions('update-tree-ui-state'),
  onSessionTitleUpdated: on('sessions:title-updated'),
  onSessionListInvalidated: on('sessions:list-invalidated'),
  onGitWorkingTreeChanged: on('git:working-tree-changed'),
  onGitStackedActionProgress: on('git:stacked-action:progress'),

  // Terminal
  getTerminalActivitySnapshot: terminal('get-activity-snapshot'),
  openTerminal: terminal('open'),
  detachTerminal: terminal('detach'),
  resizeTerminal: terminal('resize'),
  clearTerminal: terminal('clear'),
  restartTerminal: terminal('restart'),
  assessTerminalClose: terminal('assess-close'),
  closeTerminal: terminal('close'),
  writeTerminal: terminal('write'),
  sendTerminalInputNow: terminal('send-input-now'),
  acknowledgeTerminalOutput: send('terminal:ack-output'),
  migrateTerminalOwner: terminal('migrate-owner'),
  onTerminalEvent: on('terminal:event'),
  onTerminalActivitySnapshot: on('terminal:activity-snapshot'),

  // Browser preview
  ...browserPreviewApi,
  ...scheduledTasksApi,
  ...desktopNotificationsApi,
  ...startupApi,
  ...sessionDataApi,

  // Window
  onFullscreenChanged: on('window:fullscreen-changed'),

  // Git
  getGitStatus: git('status'),
  commitGit: git('commit'),
  getGitDiff: git('diff'),
  getGitBranchDiff: git('branch-diff'),
  getGitAllChangesDiff: git('all-diff'),
  stageAllGitChanges: git('working-tree:stage-all'),
  revertAllGitChanges: git('working-tree:revert-all'),
  mutateGitWorkingTree: git('working-tree:mutate'),
  listGitBranches: git('branches:list'),
  checkoutGitBranch: git('branches:checkout'),
  createGitBranch: git('branches:create'),
  validateGitBranchName: git('branches:validate-name'),
  ...worktreesApi,
  ...linkedChangeRequestsApi,
  ...linkedIssuesApi,
  getLocalVcsStatus: git('vcs-status:local'),
  getRemoteVcsStatus: git('vcs-status:remote'),
  runStackedGitAction: git('stacked-action:run'),
  cancelStackedGitAction: git('stacked-action:cancel'),
  preflightChangeRequest: git('change-request:preflight'),
  listChangeRequests: git('change-request:list'),
  checkoutChangeRequest: git('change-request:checkout'),
  getChangeRequestPanel: git('change-request:panel'),
  mergeChangeRequest: git('change-request:merge'),
  ...sourceControlApi,

  // Attachments and voice
  ...attachmentApi,

  // Standards & Skills
  getStandardsStatus: invoke('standards:get-status'),
  getEffectiveAgents: invoke('standards:get-effective-agents'),
  listSkills: invoke('skills:list'),
  setSkillEnabled: invoke('skills:set-enabled'),
  getSkillPreview: invoke('skills:get-preview'),

  // Shell / App
  copyToClipboard: send('clipboard:write-text'),
  copyRichTextToClipboard: send('clipboard:write-rich-text'),
  readFromClipboard: invoke('clipboard:read-text'),
  readClipboardImage: invoke('clipboard:read-image'),
  openLogsDir: app('open-logs-dir'),
  getLogsPath: app('get-logs-path'),
  openPath: invoke('shell:open-path'),
  revealPath: invoke('shell:reveal-path'),

  // Dialog
  showConfirm: invoke('dialog:confirm'),

  // Waggle
  sendWaggleMessage: agent('send-waggle-message'),
  cancelWaggle: send('agent:cancel-waggle'),
  onWaggleEvent: on('waggle:event'),
  onWaggleTurnEvent: on('waggle:turn-event'),

  // Auth
  startOAuth: auth('start-oauth'),
  submitAuthCode: auth('submit-code'),
  cancelOAuth: auth('cancel-oauth'),
  setProviderApiKey: auth('set-api-key'),
  disconnectAuth: auth('disconnect'),
  getAuthAccountInfo: auth('get-account-info'),
  onOAuthStatus: on('auth:oauth-status'),

  // Waggle presets
  listWagglePresets: invoke('waggle-presets:list'),
  saveWagglePreset: invoke('waggle-presets:save'),
  deleteWagglePreset: invoke('waggle-presets:delete'),

  // Feedback
  checkGhCli: feedback('check-gh'),
  collectDiagnostics: feedback('collect-diagnostics'),
  getRecentLogs: feedback('get-recent-logs'),
  submitFeedback: feedback('submit'),
  generateFeedbackMarkdown: feedback('generate-markdown'),
  checkGithubStar: invoke('github-star:check'),
  starOpenWaggleRepo: invoke('github-star:star'),
  getNetworkProxy: invoke('network-proxy:get'),
  saveNetworkProxy: invoke('network-proxy:save'),
  openExternal: invoke('shell:open-external'),
  fetchFavicon: invoke('shell:fetch-favicon'),
  getProjectIcon: invoke('project-icon:get'),

  // Composer
  suggestFiles: invoke('composer:file-suggest'),

  // Workspace files
  listSyntaxThemes: syntaxThemes('list'),
  selectSyntaxThemeImport: syntaxThemes('select-import'),
  applySyntaxThemeImport: syntaxThemes('apply-import'),
  removeSyntaxTheme: syntaxThemes('remove'),
  searchWorkspaceFiles: workspaceFiles('search'),
  searchWorkspaceContent: workspaceFiles('search-content'),
  cancelWorkspaceContentSearch: workspaceFiles('cancel-content-search'),
  readWorkspaceFile: workspaceFiles('read'),
  readWorkspaceFileWithEncoding: workspaceFiles('read-with-encoding'),
  writeWorkspaceFile: workspaceFiles('write'),
  applyWorkspaceDocumentEdits: workspaceFiles('apply-document-edits'),
  listWorkspaceExternalEditors: workspaceFiles('list-external-editors'),
  openWorkspaceFileExternal: workspaceFiles('open-external'),
  openAbsoluteFileExternal: workspaceFiles('open-absolute-external'),
  createWorkspaceEntry: workspaceFiles('create-entry'),
  moveWorkspaceEntry: workspaceFiles('move-entry'),
  duplicateWorkspaceEntry: workspaceFiles('duplicate-entry'),
  trashWorkspaceEntry: workspaceFiles('trash-entry'),
  revealWorkspaceEntry: workspaceFiles('reveal-entry'),
  watchWorkspaceFiles: workspaceFiles('watch'),
  unwatchWorkspaceFiles: workspaceFiles('unwatch'),
  onWorkspaceFilesChanged: on('workspace-files:changed'),
  readWorkspaceFilePage: workspaceFiles('read-page'),

  // Auto-updater
  checkForUpdates: updater('check'),
  installUpdate: updater('install'),
  installUpdateNow: updater('install-now'),
  getUpdateStatus: updater('get-status'),
  getAppVersion: app('get-version'),
  getDesktopNativeAdmissionIssue: app('get-native-admission-issue'),
  getUsageStatisticsBlock: app('get-usage-statistics-block'),
  ...onboardingApi,
  recoverDesktopNativeAdmission: app('recover-native-admission'),
  onDesktopNativeAdmissionChanged: on('app:native-admission-changed'),
  onUpdateStatus: on('updater:status-changed'),
}
