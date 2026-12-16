/**
 * What a test passes to the Run's `hive` tool and reads from its result, for the Chat Hive
 * harness (`chat-hive.test-harness.ts`).
 */
export interface HiveToolResult {
  readonly text: string
  readonly isError: boolean
  readonly details: unknown
}

/**
 * A value a test passes to the `hive` tool: a scalar, a list of ids, or an object such as a target
 * (`{ type, sessionId }`), a schedule (`{ kind, everyMinutes }`) or a response (`{ kind, accepted }`).
 */
type HiveToolParam =
  | string
  | number
  | boolean
  | readonly string[]
  | Readonly<Record<string, string | number | boolean>>
  | undefined

export type HiveToolCall = (params: Record<string, HiveToolParam>) => Promise<HiveToolResult>

function lifecycleOutcome(result: HiveToolResult) {
  const details = result.details
  if (
    typeof details === 'object' &&
    details !== null &&
    'response' in details &&
    typeof details.response === 'object' &&
    details.response !== null &&
    'outcome' in details.response &&
    typeof details.response.outcome === 'object' &&
    details.response.outcome !== null
  ) {
    return details.response.outcome
  }
  throw new Error(`The Hive tool returned no outcome: ${result.text}`)
}

/** The Session a spawn, launch or create in a Hive tool result made. */
export function createdSessionId(result: HiveToolResult) {
  const outcome = lifecycleOutcome(result)
  if ('sessionId' in outcome && typeof outcome.sessionId === 'string') return outcome.sessionId
  throw new Error(`No Session was created: ${result.text}`)
}

/** The Delegation a spawn in a Hive tool result made. */
export function spawnedDelegationId(result: HiveToolResult) {
  const outcome = lifecycleOutcome(result)
  if ('delegationId' in outcome && typeof outcome.delegationId === 'string') {
    return outcome.delegationId
  }
  throw new Error(`No Worker was spawned: ${result.text}`)
}
