import type { UsageStatisticsEnvironmentBlock } from '../usage-statistics/enablement'
import type { AgentSendPayload, AgentSendReport, PreparedAttachment } from './agent'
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
import type { GuiStartupStatus } from './gui-startup'
import type { IpcGitInvokeChannelMap } from './ipc-invoke-git'
import type { IpcTerminalInvokeChannelMap } from './ipc-invoke-terminal'
import type { IpcWorkspaceFileInvokeChannelMap } from './ipc-invoke-workspace-files'
import type { SupportedModelId } from './llm'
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
import type { VoiceTranscriptionRequest, VoiceTranscriptionResult } from './voice'
import type { WaggleConfig, WagglePreset } from './waggle'

// ─── IPC Channel Map ─────────────────────────────────────────
// Single source of truth for every IPC channel.
// Each entry defines: [channel name, args tuple, return type]

export interface IpcIntegrationInvokeChannelMap
  extends IpcWorkspaceFileInvokeChannelMap, IpcGitInvokeChannelMap, IpcTerminalInvokeChannelMap {
  'attachments:prepare': {
    args: [projectPath: string, paths: string[]]
    return: PreparedAttachment[]
  }
  /**
   * Prepares files for a Chat, which has no project (ADR 0076): any type, a type the reader
   * refuses as a `file` the agent gets only as its copy in the Chat folder.
   */
  'attachments:prepare-for-chat': {
    args: [paths: string[]]
    return: PreparedAttachment[]
  }
  'attachments:prepare-from-text': {
    /** `name`: the composer's label; the prompt file is named after it, and so is the attachment. */
    args: [text: string, operationId: string, name?: string]
    return: PreparedAttachment
  }
  /** A pasted image has no file on disk, so its bytes are the attachment (ADR 0068). */
  'attachments:prepare-image-from-bytes': {
    args: [bytes: Uint8Array, fileName: string, mimeType: string]
    return: PreparedAttachment
  }
  /**
   * Internal Host UI transport channel; not exposed through the preload API. The Session Host's
   * form of `attachments:prepare-image-from-bytes`: the bytes as base64, since the Host UI
   * transport carries JSON. `upload` completes an `attachments:upload-image-chunk` upload with this
   * last part, for an image larger than one Host call carries.
   */
  'attachments:prepare-image-from-base64': {
    args: [
      bytesBase64: string,
      fileName: string,
      mimeType: string,
      upload?: { readonly uploadId: string; readonly offset: number },
    ]
    return: PreparedAttachment
  }
  /**
   * Internal Host UI transport channel; not exposed through the preload API. One part of a pasted
   * image larger than one Host call carries, as base64, at the offset the Host has received.
   */
  'attachments:upload-image-chunk': {
    args: [uploadId: string, offset: number, bytesBase64: string]
    return: { readonly receivedBytes: number }
  }
  'attachments:discard': {
    args: [attachment: PreparedAttachment]
    return: undefined
  }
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
  'voice:transcribe-local': {
    args: [payload: VoiceTranscriptionRequest]
    return: VoiceTranscriptionResult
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
  'app:get-native-admission-issue': {
    args: []
    return: string | null
  }
  'app:get-usage-statistics-block': {
    args: []
    return: UsageStatisticsEnvironmentBlock | null
  }
  'app:recover-native-admission': {
    args: []
    return: DesktopNativeRecoveryOutcome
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
    return: undefined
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
