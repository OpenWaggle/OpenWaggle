import type { IpcAuthorizationGrantInvokeChannelMap } from './ipc-invoke-authorization-grants'
import type { IpcBrowserPreviewInvokeChannelMap } from './ipc-invoke-browser-preview'
import type { IpcConfigInvokeChannelMap } from './ipc-invoke-config'
import type { IpcCoreInvokeChannelMap } from './ipc-invoke-core'
import type { IpcDesktopNotificationsInvokeChannelMap } from './ipc-invoke-desktop-notifications'
import type { IpcDesktopRelayInvokeChannelMap } from './ipc-invoke-desktop-relay'
import type { IpcExtensionInstallInvokeChannelMap } from './ipc-invoke-extension-install'
import type { IpcGitInvokeChannelMap } from './ipc-invoke-git'
import type { IpcHostSecretsInvokeChannelMap } from './ipc-invoke-host-secrets'
import type { IpcInlineVisualizationInvokeChannelMap } from './ipc-invoke-inline-visualization'
import type { IpcIntegrationInvokeChannelMap } from './ipc-invoke-integrations'
import type { IpcLinkedChangeRequestInvokeChannelMap } from './ipc-invoke-linked-change-requests'
import type { IpcLinkedIssuesInvokeChannelMap } from './ipc-invoke-linked-issues'
import type { IpcMcpInvokeChannelMap } from './ipc-invoke-mcp'
import type { IpcMemoryInvokeChannelMap } from './ipc-invoke-memory'
import type { IpcNetworkProxyInvokeChannelMap } from './ipc-invoke-network-proxy'
import type { IpcParallelWaggleInvokeChannelMap } from './ipc-invoke-parallel-waggle'
import type { IpcPinnedSessionInvokeChannelMap } from './ipc-invoke-pins'
import type { IpcProjectActionInvokeChannelMap } from './ipc-invoke-project-actions'
import type { IpcProviderUsageInvokeChannelMap } from './ipc-invoke-provider-usage'
import type { IpcScheduledTasksInvokeChannelMap } from './ipc-invoke-scheduled-tasks'
import type { IpcSessionHostRestartInvokeChannelMap } from './ipc-invoke-session-host-restart'
import type { IpcSessionPopOutInvokeChannelMap } from './ipc-invoke-session-pop-out'
import type { IpcWebSearchInvokeChannelMap } from './ipc-invoke-web-search'
import type { IpcWorktreesInvokeChannelMap } from './ipc-invoke-worktrees'

export type IpcInvokeChannelMap = IpcCoreInvokeChannelMap &
  IpcBrowserPreviewInvokeChannelMap &
  IpcIntegrationInvokeChannelMap &
  IpcGitInvokeChannelMap &
  IpcMcpInvokeChannelMap &
  IpcMemoryInvokeChannelMap &
  IpcParallelWaggleInvokeChannelMap &
  IpcPinnedSessionInvokeChannelMap &
  IpcProjectActionInvokeChannelMap &
  IpcProviderUsageInvokeChannelMap &
  IpcAuthorizationGrantInvokeChannelMap &
  IpcInlineVisualizationInvokeChannelMap &
  IpcScheduledTasksInvokeChannelMap &
  IpcWorktreesInvokeChannelMap &
  IpcDesktopNotificationsInvokeChannelMap &
  IpcWebSearchInvokeChannelMap &
  IpcSessionPopOutInvokeChannelMap &
  IpcSessionHostRestartInvokeChannelMap &
  IpcConfigInvokeChannelMap &
  IpcHostSecretsInvokeChannelMap &
  IpcDesktopRelayInvokeChannelMap &
  IpcExtensionInstallInvokeChannelMap &
  IpcLinkedChangeRequestInvokeChannelMap &
  IpcLinkedIssuesInvokeChannelMap &
  IpcNetworkProxyInvokeChannelMap
