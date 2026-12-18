import { Schema, safeDecodeUnknown } from '@shared/schema'

export interface ExtractedError {
  readonly message: string
  readonly classifyTarget: string
}

/**
 * A provider's machine code: OpenAI's `insufficient_quota`, Z.ai's `"1308"`, Gemini's `429`. Any
 * shape decodes, so an unexpected one never drops the message; `codeText` keeps strings and numbers.
 */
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
  type: Schema.optionalKey(Schema.String),
  code: errorCode,
  subreason: errorCode,
})

type InnerErrorData = typeof innerErrorSchema.Type

interface ParsedInnerError {
  readonly data: InnerErrorData
  /** Text after the JSON, such as the usage link Pi adds after a ChatGPT limit's body. */
  readonly trailing: string
}

function decodeInnerErrorJson(json: string) {
  try {
    const parsed: unknown = JSON.parse(json)
    const result = safeDecodeUnknown(innerErrorSchema, parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function parseInnerErrorData(raw: string) {
  const jsonStart = raw.indexOf('{')
  if (jsonStart < 0) return null
  const whole = decodeInnerErrorJson(raw.slice(jsonStart))
  if (whole) return { data: whole, trailing: '' } satisfies ParsedInnerError
  // Pi appends a hint line after some provider bodies, which no JSON parser reads past.
  const jsonEnd = raw.lastIndexOf('}') + 1
  if (jsonEnd <= jsonStart) return null
  const data = decodeInnerErrorJson(raw.slice(jsonStart, jsonEnd))
  return data ? ({ data, trailing: raw.slice(jsonEnd).trim() } satisfies ParsedInnerError) : null
}

function codeText(code: unknown) {
  return typeof code === 'string' || typeof code === 'number' ? String(code) : undefined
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

function extractedFromInnerErrorData(
  { data, trailing }: ParsedInnerError,
  httpStatus: string | undefined,
) {
  const shown = (message: string) => (trailing ? `${message}\n${trailing}` : message)
  if (data.error?.message) {
    const result: ExtractedError | null = extractedFromErrorMessage(shown(data.error.message), [
      data.error.status,
      data.error.type,
      codeText(data.error.code),
      httpStatus,
    ])
    return result
  }

  if (data.message) {
    const result: ExtractedError | null = extractedFromErrorMessage(shown(data.message), [
      data.type,
      codeText(data.code),
      codeText(data.subreason),
      httpStatus,
    ])
    return result
  }

  return null
}

/** `429 {...}` from an SDK, or `OpenAI API error (429): {...}` from Pi's provider error format. */
const HTTP_STATUS_BEFORE_BODY =
  /^\s*(?<sdkStatus>\d{3})\b|^[^{]*?\bAPI error \((?<piStatus>\d{3})\)/

function httpStatusBeforeBody(raw: string) {
  const groups = HTTP_STATUS_BEFORE_BODY.exec(raw)?.groups
  return groups?.sdkStatus ?? groups?.piStatus
}

/**
 * Extract provider SDK inner error messages while keeping provider status
 * context available for classification.
 */
export function extractInnerErrorMessage(raw: string) {
  const parsed = parseInnerErrorData(raw)
  const error: ExtractedError | null = parsed
    ? extractedFromInnerErrorData(parsed, httpStatusBeforeBody(raw))
    : null
  return error
}
