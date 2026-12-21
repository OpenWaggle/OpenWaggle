import type { UsageStatisticsEnvironmentBlock } from '../usage-statistics/enablement'
import type {
  UsageStatisticsHeardFromAnswer,
  UsageStatisticsHeardFromQuestion,
} from '../usage-statistics/heard-from'
import type { AgentSendPayload, AgentSendReport } from './agent'
import type { OAuthAccountInfo, OAuthProvider } from './auth'
import type { ActiveRunInfo, BackgroundRunSnapshot } from './background-run'
import type { SessionId, WagglePresetId } from './brand'
import type { ClipboardImageBytes } from './clipboard'
import type { FileSuggestion } from './composer'
import type {
  DiagnosticsInfo,
  FeedbackPayload,
  FeedbackSubmitResult,
  GhCliStatus,
} from './feedback'
import type { OllamaConnectOutcome, OllamaDetection } from './first-run'
import type { GuiStartupStatus } from './gui-startup'
import type { SessionHostConnectionState } from './session-host-connection'
import type { IpcAttachmentInvokeChannelMap } from './ipc-invoke-attachments'
import type { IpcGitInvokeChannelMap } from './ipc-invoke-git'
import type { IpcTerminalInvokeChannelMap } from './ipc-invoke-terminal'
import type { IpcVoiceInvokeChannelMap } from './ipc-invoke-voice'
import type { IpcWorkspaceFileInvokeChannelMap } from './ipc-invoke-workspace-files'
import type { ProviderCredentialState, SupportedModelId } from './llm'
import type { DesktopNativeRecoveryOutcome } from './openwaggle-desktop-api'
import type { AgentPhaseState } from './phase'
import type {
  AgentsInstructionStatus,
  AgentsResolutionResult,
  SkillCatalogResult,
} from './standards'
import type { TurnCheckpointSummary, TurnDiff, TurnDiffFileSummary } from './turn-diff'
import type { UpdateChannel } from './update-channel'
import type { UpdateStatus } from './updater'
import type { WaggleConfig, WagglePreset } from './waggle'

// ─── IPC Channel Map ─────────────────────────────────────────
// Single source of truth for every IPC channel.
// Each entry defines: [channel name, args tuple, return type]

export interface IpcIntegrationInvokeChannelMap
  extends
    IpcAttachmentInvokeChannelMap,
    IpcWorkspaceFileInvokeChannelMap,
    IpcGitInvokeChannelMap,
    IpcTerminalInvokeChannelMap,
    IpcVoiceInvokeChannelMap {
  'agent:get-phase': {
    args: [sessionId: SessionId]
    return: AgentPhaseState | null
  }
  /** The Sessions the calling window shows, whose streamed deltas it gets about 30 times a second. */
  'agent:set-shown-sessions': {
    args: [sessionIds: readonly SessionId[]]
    return: undefined
  }
  'agent:get-background-run': {
    args: [sessionId: SessionId]
    return: BackgroundRunSnapshot | null
  }
  'agent:list-active-runs': {
    args: []
    return: ActiveRunInfo[]
  }
  /**
   * Restart now on an update stops every active Run and compaction in the Session Host, which
   * records the app's update as what stopped each Run (#667). Only the main process calls it.
   */
  'agent:interrupt-runs-for-update': {
    args: []
    return: undefined
  }
  'standards:get-status': {
    args: [projectPath: string]
    return: { agents: AgentsInstructionStatus; agentsPath: string; error?: string }
  }
  'standards:get-effective-agents': {
    args: [projectPath: string, targetPath?: string]
    return: AgentsResolutionResult
  }
  'skills:list': {
    args: [projectPath: string]
    return: SkillCatalogResult
  }
  'skills:set-enabled': {
    args: [projectPath: string, skillId: string, enabled: boolean]
    return: undefined
  }
  'skills:get-preview': {
    args: [projectPath: string, skillId: string]
    return: { markdown: string }
  }
  'dialog:confirm': {
    args: [message: string, detail?: string]
    return: boolean
  }
  'clipboard:read-text': {
    args: []
    return: string
  }
  'clipboard:read-image': {
    args: []
    return: ClipboardImageBytes | null
  }
  'app:open-logs-dir': {
    args: []
    return: undefined
  }
  /** Answered before the Session Host is ready, like `app:retry-startup` and the logs folder. */
  'app:get-startup-status': {
    args: []
    return: GuiStartupStatus
  }
  'app:retry-startup': {
    args: []
    return: undefined
  }
  'app:get-logs-path': {
    args: []
    return: string
  }
  'app:get-session-host-connection': {
    args: []
    return: SessionHostConnectionState
  }
  'app:get-native-admission-issue': {
    args: []
    return: string | null
  }
  'app:get-usage-statistics-block': {
    args: []
    return: UsageStatisticsEnvironmentBlock | null
  }
  /** Whether the Welcome screen asks "How did you hear about OpenWaggle?" now. */
  'app:get-usage-statistics-heard-from-question': {
    args: []
    return: UsageStatisticsHeardFromQuestion
  }
  'app:answer-usage-statistics-heard-from': {
    args: [answer: UsageStatisticsHeardFromAnswer]
    return: undefined
  }
  'app:recover-native-admission': {
    args: []
    return: DesktopNativeRecoveryOutcome
  }
  /** The first-run dialog: whether a local Ollama server answers, and its models. */
  'first-run:detect-ollama': {
    args: []
    return: OllamaDetection
  }
  /** Probes Ollama again and adds the chat models it reports to Pi's `models.json`. */
  'first-run:connect-ollama': {
    args: []
    return: OllamaConnectOutcome
  }
  /** Writes the bundled sample project, once, and returns its folder. */
  'first-run:prepare-sample-project': {
    args: []
    return: string
  }
  // Waggle mode
  'agent:send-waggle-message': {
    args: [
      sessionId: SessionId,
      payload: AgentSendPayload,
      model: SupportedModelId,
      config: WaggleConfig,
    ]
    return: AgentSendReport
  }
  // Auth
  'auth:start-oauth': {
    args: [provider: OAuthProvider]
    return: undefined
  }
  'auth:disconnect': {
    args: [provider: OAuthProvider]
    return: undefined
  }
  'auth:get-account-info': {
    args: [provider: OAuthProvider]
    return: OAuthAccountInfo
  }
  /** Every listed provider's account in one call; the settings gate read them one by one. */
  'auth:get-account-infos': {
    args: [providers: readonly OAuthProvider[]]
    return: Readonly<Partial<Record<OAuthProvider, OAuthAccountInfo>>>
  }
  'auth:submit-code': {
    args: [provider: OAuthProvider, code: string]
    return: undefined
  }
  'auth:cancel-oauth': {
    args: [provider: OAuthProvider]
    return: undefined
  }
  'auth:set-api-key': {
    args: [provider: string, apiKey: string]
    return: ProviderCredentialState
  }
  // Waggle presets
  'waggle-presets:list': {
    args: [projectPath?: string | null]
    return: WagglePreset[]
  }
  'waggle-presets:save': {
    args: [preset: WagglePreset, projectPath?: string | null]
    return: WagglePreset
  }
  'waggle-presets:delete': {
    args: [id: WagglePresetId, projectPath?: string | null]
    return: undefined
  }
  // Feedback
  'feedback:check-gh': {
    args: []
    return: GhCliStatus
  }
  'feedback:collect-diagnostics': {
    args: []
    return: DiagnosticsInfo
  }
  'feedback:get-recent-logs': {
    args: [lineCount: number]
    return: string
  }
  'feedback:submit': {
    args: [payload: FeedbackPayload]
    return: FeedbackSubmitResult
  }
  'feedback:generate-markdown': {
    args: [payload: FeedbackPayload]
    return: string
  }
  'github-star:check': {
    args: []
    return: { readonly starred: boolean }
  }
  'github-star:star': {
    args: []
    return: { readonly starred: boolean }
  }
  'shell:open-external': {
    args: [url: string]
    return: undefined
  }
  'shell:open-path': {
    args: [path: string]
    return: undefined
  }
  'shell:reveal-path': {
    args: [path: string]
    return: undefined
  }
  // Composer
  'composer:file-suggest': {
    args: [projectPath: string, query: string]
    return: FileSuggestion[]
  }
  // Auto-updater
  'updater:check': {
    args: [channel?: UpdateChannel]
    return: undefined
  }
  'updater:install': {
    args: []
    return: undefined
  }
  'updater:install-now': {
    args: []
    return: undefined
  }
  'updater:get-status': {
    args: []
    return: UpdateStatus
  }
  'app:get-version': {
    args: []
    return: string
  }
  'sessions:turn-checkpoints:list': {
    args: [id: SessionId]
    return: TurnCheckpointSummary[]
  }
  'sessions:turn-diff:get': {
    args: [id: SessionId, turnId: string]
    return: TurnDiff | null
  }
  'sessions:turn-diff-files:get': {
    args: [id: SessionId, turnId: string]
    return: readonly TurnDiffFileSummary[]
  }
  /** Every listed turn's changed files in one read, keyed by turn id (one call per Session open). */
  'sessions:turn-diff-files:list': {
    args: [id: SessionId, turnIds: readonly string[]]
    return: Readonly<Record<string, readonly TurnDiffFileSummary[]>>
  }
}
