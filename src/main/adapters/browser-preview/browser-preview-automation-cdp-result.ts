import { Schema, safeDecodeUnknown } from '@shared/schema'

/** The longest JavaScript error text an evaluation failure repeats from the page. */
const JAVASCRIPT_ERROR_LENGTH = 1_000

/** The fields of CDP `Runtime.ExceptionDetails` that name the error. */
const exceptionDetailsSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  exception: Schema.optionalKey(
    Schema.Struct({
      description: Schema.optionalKey(Schema.String),
      value: Schema.optionalKey(Schema.Unknown),
    }),
  ),
})

const evaluationResponseSchema = Schema.Struct({
  result: Schema.optionalKey(
    Schema.Struct({
      value: Schema.optionalKey(Schema.Unknown),
      description: Schema.optionalKey(Schema.String),
    }),
  ),
  exceptionDetails: Schema.optionalKey(Schema.Unknown),
})

const compileResponseSchema = Schema.Struct({
  exceptionDetails: Schema.optionalKey(Schema.Unknown),
})

/**
 * The error a CDP exception names: the exception's description without its stack, else the thrown
 * value, else CDP's own text, bounded so a page cannot flood the agent's tool result.
 */
function browserPreviewCdpExceptionText(details: unknown) {
  const decoded = safeDecodeUnknown(exceptionDetailsSchema, details)
  if (!decoded.success) return 'Unknown JavaScript error'
  const { exception, text } = decoded.data
  const description = exception?.description?.split('\n', 1)[0]
  const thrown =
    exception?.value === undefined || exception.value === null
      ? undefined
      : JSON.stringify(exception.value)
  const message = description ?? thrown ?? text ?? 'Unknown JavaScript error'
  return message.slice(0, JAVASCRIPT_ERROR_LENGTH)
}

export function browserPreviewCdpEvaluationValue(response: unknown) {
  const decoded = safeDecodeUnknown(evaluationResponseSchema, response)
  if (!decoded.success) throw new Error('Chromium returned a malformed evaluation response.')
  if (decoded.data.exceptionDetails !== undefined) {
    throw new Error(
      `Browser preview JavaScript threw: ${browserPreviewCdpExceptionText(decoded.data.exceptionDetails)}`,
    )
  }
  return decoded.data.result?.value ?? decoded.data.result?.description ?? null
}

/** The syntax error a `Runtime.compileScript` response reports, or `null` when the script parsed. */
export function browserPreviewCdpCompileError(response: unknown) {
  const decoded = safeDecodeUnknown(compileResponseSchema, response)
  if (!decoded.success) throw new Error('Chromium returned a malformed compile response.')
  return decoded.data.exceptionDetails === undefined
    ? null
    : browserPreviewCdpExceptionText(decoded.data.exceptionDetails)
}
