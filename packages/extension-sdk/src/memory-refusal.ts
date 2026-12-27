import { MEMORY_REFUSAL_CODE } from './internal/memory-refusal.js'

/**
 * Throw this from `save`, `delete` or `setLoad` when the provider understands the request and will
 * not do it, such as a note the user changed a moment ago. OpenWaggle shows `reason` to the user
 * and to the agent, after the provider's name.
 *
 * Any other error a provider throws, and this one from any other method, is shown as a general
 * message, with its own message only in OpenWaggle's log.
 *
 * Write `reason` as one or two plain sentences that say what is wrong and what to do about it.
 * OpenWaggle shows at most 300 characters on one line, as plain text. Leave out full file paths,
 * internals and secrets, because the reason is also sent to the model.
 */
export class MemoryProviderRefusedError extends Error {
  readonly code = MEMORY_REFUSAL_CODE
  readonly reason: string

  constructor(reason: string, options?: ErrorOptions) {
    super(reason, options)
    this.name = 'MemoryProviderRefusedError'
    this.reason = reason
  }
}
