const MAX_ERROR_CAUSE_DEPTH = 4

const UNCONFIRMED_MESSAGE =
  'The desktop action could not be confirmed after dispatch. It may have completed; it was not retried.'
const NOT_RETRIED_SUFFIX = 'It may have partly run, so it was not retried.'

/**
 * The GUI may already have performed this action. Never automatically replay it. When the desktop
 * reported why the action failed, `reason` carries that (bounded) reason to the agent.
 */
export class DesktopOperationIndeterminateError extends Error {
  readonly code = 'desktop_operation_indeterminate'

  constructor(options?: ErrorOptions & { readonly reason?: string }) {
    const reason = options?.reason?.trim()
    super(
      reason
        ? `${/[.!?]$/.test(reason) ? reason : `${reason}.`} ${NOT_RETRIED_SUFFIX}`
        : UNCONFIRMED_MESSAGE,
      options?.cause === undefined ? undefined : { cause: options.cause },
    )
    this.name = 'DesktopOperationIndeterminateError'
  }
}

export function desktopUnavailableError() {
  return new Error(
    'An attached OpenWaggle desktop is required for this operation. Open or reconnect the desktop and retry.',
  )
}

export function isIndeterminateDesktopOperation(error: unknown, depth = 0): boolean {
  if (error instanceof DesktopOperationIndeterminateError) return true
  if (depth >= MAX_ERROR_CAUSE_DEPTH) return false
  if (
    error instanceof AggregateError &&
    error.errors.some((nested: unknown) => isIndeterminateDesktopOperation(nested, depth + 1))
  ) {
    return true
  }
  return error instanceof Error && isIndeterminateDesktopOperation(error.cause, depth + 1)
}
