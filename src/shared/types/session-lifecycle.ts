import type { SchemaType } from '@shared/schema'
import type {
  createChatCommandSchema,
  delegationSpecificationSchema,
  forkCommandSchema,
  forkWorkspaceSchema,
  launchChatCommandSchema,
  launchWorkspaceSchema,
  sessionLifecycleCommandSchema,
  sessionLifecycleOutcomeSchema,
  sessionLifecycleRequestSchema,
  sessionLifecycleResponseSchema,
  spawnWorkspaceSchema,
  specializationSchema,
} from '@shared/schemas/session-lifecycle'
import type { SessionCapability } from './session-capability'
import type { ThinkingLevel } from './settings'

export const SESSION_LIFECYCLE_OPERATIONS = ['create', 'fork', 'launch', 'spawn'] as const
export const SESSION_LIFECYCLE_CONTRACT_VERSION = 2 as const

export type LaunchWorkspaceSelection = SchemaType<typeof launchWorkspaceSchema>

export type SpawnWorkspaceSelection = SchemaType<typeof spawnWorkspaceSchema>

export type ForkWorkspaceSelection = SchemaType<typeof forkWorkspaceSchema>

export type SessionExecutionSpecialization = SchemaType<typeof specializationSchema>

export interface ResolvedSessionExecutionProfile {
  readonly modelId: string
  readonly thinkingLevel: ThinkingLevel
  readonly agentDefinitionName?: string
  readonly tools?: readonly string[]
  readonly skills?: readonly string[]
  readonly mcpServers?: readonly string[]
  readonly sessionCapabilities?: readonly SessionCapability[]
}

export type DelegationSpecificationInput = SchemaType<typeof delegationSpecificationSchema>

export type ForkSessionCommand = SchemaType<typeof forkCommandSchema>

export type SessionLifecycleCommand = SchemaType<typeof sessionLifecycleCommandSchema>

/** A `create` that makes a Chat, with no project (ADR 0075). */
export type CreateChatCommand = SchemaType<typeof createChatCommandSchema>

/** A `launch` that makes a Chat and starts its first Run, for a Launch schedule (ADR 0075). */
export type LaunchChatCommand = SchemaType<typeof launchChatCommandSchema>

/** A lifecycle command that makes a Chat, which belongs to no project. */
export type ChatLifecycleCommand = CreateChatCommand | LaunchChatCommand

/** Every lifecycle command but those that make a Chat: each names or inherits a project. */
export type ProjectLifecycleCommand = Exclude<SessionLifecycleCommand, ChatLifecycleCommand>

export function isCreateChatCommand(
  command: SessionLifecycleCommand,
): command is CreateChatCommand {
  return command.operation === 'create' && 'chat' in command
}

export function isChatLifecycleCommand(
  command: SessionLifecycleCommand,
): command is ChatLifecycleCommand {
  return 'chat' in command
}

/** The message a new Chat's folder is named from: the one it starts with. */
export function chatFirstMessage(command: ChatLifecycleCommand) {
  return command.operation === 'create' ? command.chat.firstMessage : command.objective
}

export type SessionLifecycleRequest = SchemaType<typeof sessionLifecycleRequestSchema>

export type SessionLifecycleOutcome = SchemaType<typeof sessionLifecycleOutcomeSchema>

export type SessionLifecycleResponse = SchemaType<typeof sessionLifecycleResponseSchema>
