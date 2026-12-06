/**
 * The Anthropic SDK's cases of the provider SDK smoke (pi-main-bundle-provider-sdk-smoke.ts). Pi's
 * Anthropic Messages API builds its client as a subclass of the SDK's class and reads
 * `Anthropic.APIError` to tell a rejected request from any other failure: from the bundle, both
 * must be the classes of anthropic-module.js, the file the main build emits beside it.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { ANTHROPIC_MODULE_FILE_NAME } from '../../src/main/adapters/pi/anthropic/anthropic-module-file'
import type { ProviderSdkCase } from './pi-main-bundle-provider-sdk-smoke'

const HTTP_BAD_REQUEST = 400

/** One server-sent event of the Messages API stream. */
function anthropicEvent(type: string, data: object) {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
}

/** The Messages API stream of one text answer, as the API sends it. */
function streamAnthropicAnswer(response: ServerResponse, answer: string) {
  response.write(
    anthropicEvent('message_start', {
      message: {
        id: 'msg_smoke',
        type: 'message',
        role: 'assistant',
        model: 'smoke-model',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 3, output_tokens: 0 },
      },
    }),
  )
  response.write(
    anthropicEvent('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
  )
  for (const text of answer.split(/(?= )/u)) {
    response.write(
      anthropicEvent('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }),
    )
  }
  response.write(anthropicEvent('content_block_stop', { index: 0 }))
  response.write(
    anthropicEvent('message_delta', {
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 2 },
    }),
  )
  response.end(anthropicEvent('message_stop', {}))
}

/** The SDK's own headers: the API version it was written for, and Stainless's. */
function fromAnthropicSdk(request: IncomingMessage) {
  return (
    request.headers['anthropic-version'] === '2023-06-01' &&
    request.headers['x-stainless-lang'] === 'js'
  )
}

/** Pi's client, a subclass of the SDK's class, streams the answer. */
export const ANTHROPIC_CASE: ProviderSdkCase = {
  fileName: ANTHROPIC_MODULE_FILE_NAME,
  provider: 'smoke-anthropic',
  api: 'anthropic-messages',
  basePath: '/anthropic',
  answer: 'anthropic sdk streamed from the bundle',
  handles: (request) => request.url?.startsWith('/anthropic/v1/messages') === true,
  stream: streamAnthropicAnswer,
  sdkHeader: fromAnthropicSdk,
}

/**
 * Claude rejecting the session's strict tools, as it does past its limits. Pi sends the request
 * again without them only for an `Anthropic.APIError` with that message, so the answer arrives, on
 * a second request, only if the SDK's error is an instance of the class Pi read from the stand-in.
 */
function strictToolsRejection() {
  let rejected = false
  return () => {
    if (rejected) return undefined
    rejected = true
    return {
      status: HTTP_BAD_REQUEST,
      headers: { 'content-type': 'application/json', 'request-id': 'req_smoke' },
      body: JSON.stringify({
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Too many strict tools (21). Max 20.' },
      }),
    }
  }
}

export const ANTHROPIC_STRICT_TOOLS_CASE: ProviderSdkCase = {
  fileName: ANTHROPIC_MODULE_FILE_NAME,
  provider: 'smoke-anthropic-strict',
  api: 'anthropic-messages',
  basePath: '/anthropic-strict',
  answer: 'anthropic sdk answered after its api error',
  handles: (request) => request.url?.startsWith('/anthropic-strict/v1/messages') === true,
  stream: streamAnthropicAnswer,
  sdkHeader: fromAnthropicSdk,
  // Pi sends the session's tools strict only to a model that supports it.
  compat: { supportsStrictTools: true },
  rejects: strictToolsRejection(),
  requests: 2,
}
