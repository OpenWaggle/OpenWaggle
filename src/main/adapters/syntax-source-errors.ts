import { isPlatformError } from 'effect/PlatformError'

export class SyntaxSourceValidationError extends Error {
  override readonly name = 'SyntaxSourceValidationError'
}

/** A file system failure: Node's coded error, or the platform error FileSystem fails with. */
function isCodedOperationalError(error: unknown) {
  return (
    isPlatformError(error) ||
    (error instanceof Error && 'code' in error && typeof error.code === 'string')
  )
}

export async function classifySyntaxSourceValidation<T>(operation: () => Promise<T>) {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof SyntaxSourceValidationError || isCodedOperationalError(error)) throw error
    throw new SyntaxSourceValidationError(
      error instanceof Error ? error.message : 'Syntax resource validation failed.',
      { cause: error },
    )
  }
}
