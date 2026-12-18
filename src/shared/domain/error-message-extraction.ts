import { Schema, safeDecodeUnknown } from '@shared/schema'

export interface ExtractedError {
  readonly message: string
  readonly classifyTarget: string
}

/** A machine-readable reason; Google sends a numeric `code`, which only a string may name. */
const errorCode = Schema.optionalKey(Schema.Unknown)

const innerErrorSchema = Schema.Struct({
  error: Schema.optionalKey(
    Schema.Struct({
      message: Schema.optionalKey(Schema.String),
      status: Schema.optionalKey(Schema.String),
      type: Schema.optionalKey(Schema.String),
      code: errorCode,
    }),
  ),
  message: Schema.optionalKey(Schema.String),
  code: errorCode,
  subreason: errorCode,
})

type InnerErrorData = typeof innerErrorSchema.Type

function parseInnerErrorData(raw: string) {
  const jsonStart = raw.indexOf('{')
  if (jsonStart < 0) return null

  try {
    const parsed: unknown = JSON.parse(raw.slice(jsonStart))
    const result = safeDecodeUnknown(innerErrorSchema, parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

/**
 * The inner message is what the user reads, but classification also needs the provider's error
 * type, status, code and subreason (#584), and the HTTP status that prefixes the JSON
 * (`402 {...billing_error...}`). Dropping them classified an OpenRouter billing error as "Something
 * went wrong".
 */
function extractedFromErrorMessage(message: string, context: readonly unknown[]) {
  const lower = message.toLowerCase()
  const extra = context.filter(
    (value): value is string =>
      typeof value === 'string' && value !== '' && !lower.includes(value.toLowerCase()),
  )
  const error: ExtractedError = {
    message,
    classifyTarget: extra.length > 0 ? `${message} [${extra.join('] [')}]` : message,
  }
  return error
}

function extractedFromInnerErrorData(data: InnerErrorData, httpStatus: string | undefined) {
  if (data.error?.message) {
    const result: ExtractedError | null = extractedFromErrorMessage(data.error.message, [
      data.error.status,
      data.error.type,
      data.error.code,
      httpStatus,
    ])
    return result
  }

  if (data.message) {
    const result: ExtractedError | null = extractedFromErrorMessage(data.message, [
      data.code,
      data.subreason,
      httpStatus,
    ])
    return result
  }

  return null
}

const LEADING_HTTP_STATUS = /^\s*(\d{3})\b/

/**
 * Extract provider SDK inner error messages while keeping provider status
 * context available for classification.
 */
export function extractInnerErrorMessage(raw: string) {
  const data = parseInnerErrorData(raw)
  const error: ExtractedError | null = data
    ? extractedFromInnerErrorData(data, LEADING_HTTP_STATUS.exec(raw)?.[1])
    : null
  return error
}
