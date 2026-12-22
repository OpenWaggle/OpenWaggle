import type { ExtensionInvokeFailureCode } from './generated/broker.js'

/**
 * Thrown by high-level Host capability helpers (such as `sdk.sqlite` and `sdk.embeddings`) when
 * the broker rejects an invocation or returns a payload that fails validation.
 */
export class ExtensionCapabilityError extends Error {
  readonly code: ExtensionInvokeFailureCode
  readonly capability: string
  readonly method: string
  readonly issues?: readonly string[]

  constructor(input: {
    readonly code: ExtensionInvokeFailureCode
    readonly capability: string
    readonly method: string
    readonly message: string
    readonly issues?: readonly string[]
  }) {
    super(input.message)
    this.name = 'ExtensionCapabilityError'
    this.code = input.code
    this.capability = input.capability
    this.method = input.method
    if (input.issues !== undefined) {
      this.issues = input.issues
    }
  }
}
