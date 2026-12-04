import type { ExtensionFactory, InlineExtension } from '@earendil-works/pi-coding-agent'
import { isChatSession } from '@shared/domain/chat-session'
import type { HydratedAgentSendPayload } from '@shared/types/agent'
import type { AgentKernelRunInput } from '../../../ports/agent-kernel-service'
import { scratchDirectorySystemPrompt } from '../pi-provider-resources'
import type {
  PiProjectRuntimeIsolationOptions,
  PiRuntimeExtensionIsolationInput,
} from './runtime-extension-isolation'
import { sessionFallbackModelReference } from './session-model-fallback'

export interface CreatePiRunSessionRuntimeInput extends PiRuntimeExtensionIsolationInput {
  readonly preparedEnvironment?: AgentKernelRunInput['preparedEnvironment']
  readonly session: AgentKernelRunInput['session']
  readonly projectPath: string
  readonly runId: AgentKernelRunInput['runId']
  readonly payload: HydratedAgentSendPayload
  readonly modelReference: AgentKernelRunInput['model']
  /** Continue on the last answering model if the selection is gone (never for a Waggle agent). */
  readonly modelFallback?: 'last-answering-model'
  readonly runAuthorizationOverride?: AgentKernelRunInput['runAuthorizationOverride']
  readonly authorityCallerId?: AgentKernelRunInput['authorityCallerId']
  readonly compactionThresholdPercent: AgentKernelRunInput['compactionThresholdPercent']
  readonly signal: AgentKernelRunInput['signal']
  readonly onEvent: AgentKernelRunInput['onEvent']
  readonly onControlAvailable?: AgentKernelRunInput['onControlAvailable']
  readonly skillToggles?: Readonly<Record<string, boolean>>
  readonly skillAllowlist?: readonly string[]
  readonly extensionFactories?: readonly InlineExtension[]
  readonly trustedExtensionFactories?: readonly ExtensionFactory[]
  readonly systemPromptAppendices?: readonly string[]
  readonly visualizationDirectory?: string
  readonly scratchDirectory?: string
  readonly steeringInputHook?: boolean
  /** The user's Chat instructions, which only a Chat's opening carries. */
  readonly chatInstructions?: string
}

/** Scratch guidance, then the caller's; the first-turn prefix budget measures this too. */
export function runSystemPromptAppendices(
  input: Pick<CreatePiRunSessionRuntimeInput, 'scratchDirectory' | 'systemPromptAppendices'>,
  describeScratchDirectory: (scratchDirectory: string) => string = scratchDirectorySystemPrompt,
) {
  const appendices = [
    ...(input.scratchDirectory ? [describeScratchDirectory(input.scratchDirectory)] : []),
    ...(input.systemPromptAppendices ?? []),
  ]
  return appendices.length > 0 ? { systemPromptAppendices: appendices } : {}
}

/**
 * A Chat's agent gets OpenWaggle's opening and the Chat instructions (ADR 0075). Keyed on the
 * Session's current binding, so a Worker sharing a Chat folder gets it too, and a Chat moved to a
 * project gets Pi's opening from its next Run.
 */
function chatPromptOptions(
  input: Pick<CreatePiRunSessionRuntimeInput, 'session' | 'chatInstructions'>,
) {
  if (!isChatSession(input.session)) return {}
  return {
    chat: {
      folderPath: input.session.chatFolderPath,
      ...(input.chatInstructions ? { instructions: input.chatInstructions } : {}),
    },
  }
}

export function runtimeIsolationOptions(input: CreatePiRunSessionRuntimeInput) {
  return {
    projectPath: input.projectPath,
    modelReference: input.modelReference,
    ...(input.modelFallback ? sessionFallbackModelReference(input.session) : {}),
    ...(input.compactionThresholdPercent !== undefined
      ? { compactionThresholdPercent: input.compactionThresholdPercent }
      : {}),
    ...(input.skillToggles ? { skillToggles: input.skillToggles } : {}),
    ...(input.skillAllowlist ? { skillAllowlist: input.skillAllowlist } : {}),
    ...(input.extensionFactories ? { extensionFactories: [...input.extensionFactories] } : {}),
    ...(input.trustedExtensionFactories
      ? { trustedExtensionFactories: [...input.trustedExtensionFactories] }
      : {}),
    ...runSystemPromptAppendices(input),
    ...(input.visualizationDirectory
      ? { visualizationDirectory: input.visualizationDirectory }
      : {}),
    ...chatPromptOptions(input),
  } satisfies PiProjectRuntimeIsolationOptions
}
