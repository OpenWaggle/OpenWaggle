/**
 * The bound Agent definition mutation's contract (agent-definition-mutation-entry.ts): the job
 * agent-definition-bound-mutation.ts hands it.
 */
import { hasStringFields, isOneOf } from '../child-script-job.ts'

/** The file the main build emits the mutation entry to, beside the main bundle. */
export const AGENT_DEFINITION_MUTATION_FILE_NAME = 'agent-definition-mutation-entry.js'

export const AGENT_DEFINITION_MUTATION_MODES = ['create', 'replace', 'delete'] as const
export type AgentDefinitionMutationMode = (typeof AGENT_DEFINITION_MUTATION_MODES)[number]

/** Test-only failure points; `none` in every real mutation. */
export const AGENT_DEFINITION_MUTATION_FAULTS = [
  'none',
  'after-pending-open',
  'after-displacement',
  'after-install',
  'occupy-destination',
] as const
export type AgentDefinitionMutationFault = (typeof AGENT_DEFINITION_MUTATION_FAULTS)[number]

export interface AgentDefinitionMutationJob {
  readonly mode: AgentDefinitionMutationMode
  /** The definition's file name in the working directory. */
  readonly destination: string
  readonly pending: string
  readonly displaced: string
  /** `dev:ino` of the definition directory, the helper's working directory. */
  readonly expectedDirectory: string
  /** `dev:ino` of the definition being replaced or deleted; `missing` for a create. */
  readonly expectedIdentity: string
  /** SHA-256 (hex) of the definition being replaced or deleted; `missing` for a create. */
  readonly expectedDigest: string
  /** SHA-256 (hex) of the new content on fd 3; `none` for a delete. */
  readonly sourceDigest: string
  readonly faultInjection: AgentDefinitionMutationFault
}

export function isAgentDefinitionMutationJob(value: unknown): value is AgentDefinitionMutationJob {
  return (
    hasStringFields(value, [
      'destination',
      'pending',
      'displaced',
      'expectedDirectory',
      'expectedIdentity',
      'expectedDigest',
      'sourceDigest',
    ]) &&
    'mode' in value &&
    isOneOf(value.mode, AGENT_DEFINITION_MUTATION_MODES) &&
    'faultInjection' in value &&
    isOneOf(value.faultInjection, AGENT_DEFINITION_MUTATION_FAULTS)
  )
}
