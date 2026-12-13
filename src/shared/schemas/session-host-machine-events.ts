import { Schema, SchemaCheck } from '@shared/schema'
import { sessionInputIdSchema } from './session-input'

/** Longer than any sign-in link a provider or MCP server sends, and still bounded. */
const MAX_CLIENT_REQUEST_URL_LENGTH = 8192
/** Loopback names a sign-in callback page may use over plain HTTP. */
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost'])

/**
 * Whether the Host may ask a client to open `url`: an `https:` page, or a plain `http:` callback
 * page on the loopback address. Anything else could start a local program or read a file.
 */
export function isAllowedClientRequestUrl(url: string) {
  if (url.length > MAX_CLIENT_REQUEST_URL_LENGTH || !URL.canParse(url)) return false
  const parsed = new URL(url)
  if (parsed.protocol === 'https:') return parsed.hostname.length > 0
  return parsed.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(parsed.hostname)
}

export const clientOpenUrlRequestSchema = Schema.Struct({
  requestId: sessionInputIdSchema,
  kind: Schema.Literal('open-url'),
  url: Schema.String.pipe(
    Schema.check(
      Schema.makeFilter(
        (value) => isAllowedClientRequestUrl(value) || 'Only https and loopback http URLs.',
      ),
    ),
  ),
  purpose: Schema.Literals(['provider-sign-in', 'mcp-sign-in']),
  expiresAt: Schema.Number.pipe(Schema.check(SchemaCheck.finite())),
})

const provider = Schema.optionalKey(Schema.String)

const oauthDeviceCodeSchema = Schema.Struct({
  userCode: Schema.String,
  verificationUri: Schema.String,
  intervalSeconds: Schema.optionalKey(Schema.Number),
  expiresInSeconds: Schema.optionalKey(Schema.Number),
})

const oauthInputPromptSchema = Schema.Struct({
  message: Schema.String,
  placeholder: Schema.optionalKey(Schema.String),
  secret: Schema.optionalKey(Schema.Boolean),
  allowEmpty: Schema.optionalKey(Schema.Boolean),
})

const oauthSelectPromptSchema = Schema.Struct({
  message: Schema.String,
  options: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
})

/** Every `OAuthFlowStatus` a provider sign-in reports, as the Host sends it to windows. */
export const oauthFlowStatusSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('idle') }),
  Schema.Struct({ type: Schema.Literal('in-progress'), provider }),
  Schema.Struct({
    type: Schema.Literal('awaiting-code'),
    provider,
    deviceCode: Schema.optionalKey(oauthDeviceCodeSchema),
    prompt: Schema.optionalKey(oauthInputPromptSchema),
    authUrl: Schema.optionalKey(Schema.String),
    instructions: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal('awaiting-selection'),
    provider,
    selection: oauthSelectPromptSchema,
  }),
  Schema.Struct({ type: Schema.Literal('code-received'), provider }),
  Schema.Struct({ type: Schema.Literal('success'), provider }),
  Schema.Struct({ type: Schema.Literal('error'), provider, message: Schema.String }),
])

export const gitActionProgressEventSchema = Schema.Struct({
  phase: Schema.Literals(['branch', 'commit', 'push', 'pr']),
  label: Schema.String,
  index: Schema.Number,
  total: Schema.Number,
})
