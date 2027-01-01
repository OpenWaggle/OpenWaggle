import { registerAgentDefinitionsHandlers } from './agent-definitions-handler'
import { registerAgentHandlers } from './agent-handler'
import { registerAttachmentHandlers } from './attachments-handler'
import { registerAuthHandlers } from './auth-handler'
import { registerBackgroundStartHandlers } from './background-start-handler'
import { registerBrowserPreviewHandlers } from './browser-preview-handler'
import { registerComposerHandlers } from './composer-handler'
import { registerDesktopNotificationsHandlers } from './desktop-notifications-handler'
import { registerWebSearchHandlers } from './web-search-handler'
import { registerDocsHandlers } from './docs-handler'
import { registerExtensionBrokerHandlers } from './extension-broker-handler'
import { registerExtensionFrameHandlers } from './extension-frame-handler'
import { registerExtensionsHandlers } from './extensions-handler'
import { registerFeedbackHandlers } from './feedback-handler'
import { registerFirstRunHandlers } from './first-run-handler'
import { registerGithubStarHandlers } from './github-star-handler'
import { registerGitHandlers } from './git'
import { registerInlineVisualizationFrameHandlers } from './inline-visualization-frame-handler'
import { registerMcpAppFrameHandlers } from './mcp-app-frame-handler'
import { registerMcpHandlers } from './mcp-handler'
import { registerLinkedChangeRequestHandlers } from './linked-change-requests-handler'
import { registerLinkedIssuesHandlers } from './linked-issues-handler'
import { registerMemoryHandlers } from './memory-handler'
import { registerNetworkProxyHandlers } from './network-proxy-handler'
import { registerParallelWaggleHandlers } from './parallel-waggle-handler'
import { registerProfileAccessHandlers } from './profile-access-handler'
import { registerProjectActionHandlers } from './project-actions-handler'
import { registerProjectHandlers } from './project-handler'
import { registerProjectIconHandlers } from './project-icon-handler'
import { registerProvidersHandlers } from './providers-handler'
import { registerScheduledTasksHandlers } from './scheduled-tasks-handler'
import { registerSessionControlHandlers } from './session-control-handler'
import { registerSessionDetailsHandlers } from './session-details-handler'
import { registerSessionResourceHandlers } from './session-resource-handler'
import { registerSessionHostRestartHandlers } from './session-host-restart-handler'
import { registerSessionResourceInvalidationBridge } from './session-resource-invalidation-bridge'
import { registerSessionsHandlers } from './sessions-handler'
import { registerSettingsHandlers } from './settings-handler'
import { registerShellHandlers } from './shell-handler'
import { registerSkillsHandlers } from './skills-handler'
import { registerSyntaxThemeHandlers } from './syntax-themes-handler'
import { registerTerminalHandlers } from './terminal-handler'
import { registerUpdaterHandlers } from './updater-handler'
import { registerUsageCostHandlers } from './usage-cost-handler'
import { registerUsageStatisticsHandlers } from './usage-statistics-handler'
import { registerVoiceHandlers } from './voice-handler'
import { registerWaggleHandlers } from './waggle-handler'
import { registerWagglePresetsHandlers } from './waggle-presets-handler'
import { registerWorkspaceFileHandlers } from './workspace-files-handler'

export {
  handOverParkedFollowUpEditHolds,
  parkFollowUpEditHolds,
  releaseParkedFollowUpEditHolds,
  windowPageCheck,
} from './session-control-handler'
export { cleanupTerminals } from './terminal-handler'

export function registerAllIpcHandlers() {
  registerProfileAccessHandlers()
  registerAgentDefinitionsHandlers()
  registerAuthHandlers()
  registerBrowserPreviewHandlers()
  registerAgentHandlers()
  registerSessionControlHandlers()
  registerSettingsHandlers()
  registerSyntaxThemeHandlers()
  registerSessionsHandlers()
  registerSessionDetailsHandlers()
  registerSessionResourceHandlers()
  registerSessionResourceInvalidationBridge()
  registerAttachmentHandlers()
  registerGitHandlers()
  registerExtensionsHandlers()
  registerExtensionBrokerHandlers()
  registerExtensionFrameHandlers()
  registerInlineVisualizationFrameHandlers()
  registerMcpAppFrameHandlers()
  registerMcpHandlers()
  registerProjectActionHandlers()
  registerProjectHandlers()
  registerProjectIconHandlers()
  registerProvidersHandlers()
  registerUsageCostHandlers()
  registerUsageStatisticsHandlers()
  registerFirstRunHandlers()
  registerScheduledTasksHandlers()
  registerBackgroundStartHandlers()
  registerTerminalHandlers()
  registerVoiceHandlers()
  registerSkillsHandlers()
  registerShellHandlers()
  registerSessionHostRestartHandlers()
  registerWaggleHandlers()
  registerWagglePresetsHandlers()
  registerFeedbackHandlers()
  registerGithubStarHandlers()
  registerNetworkProxyHandlers()
  registerUpdaterHandlers()
  registerComposerHandlers()
  registerDocsHandlers()
  registerDesktopNotificationsHandlers()
  registerMemoryHandlers()
  registerLinkedChangeRequestHandlers()
  registerLinkedIssuesHandlers()
  registerParallelWaggleHandlers()
  registerWebSearchHandlers()
  registerWorkspaceFileHandlers()
}
