import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { onTestFinished, vi } from 'vitest'
import {
  createOpenWagglePiSession,
  type OpenWagglePiSessionOptions,
} from './openwaggle-pi-session.test-support'

/** Runs one Session that loads the web tools with `tool_search` and searches for `query`. */
export async function searchOnce(query: string, options: OpenWagglePiSessionOptions = {}) {
  const { session, faux } = await createOpenWagglePiSession(options)
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('tool_search', { query: 'web search' }, { id: 'find' }), {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage(fauxToolCall('web_search', { query }, { id: 'search' }), {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('done'),
  ])
  await session.prompt(`Search for ${query}`)
  return { messages: session.messages }
}

/** Exa's keyless endpoint answering with `result`, as one server-sent event. */
export function exaEvent(result: unknown) {
  return new Response(
    `event: message\ndata: ${JSON.stringify({ result, jsonrpc: '2.0', id: 1 })}\n`,
    {
      headers: { 'content-type': 'text/event-stream' },
    },
  )
}

/** DuckDuckGo's HTML results page listing `results`, as the fork reads it. */
export function duckDuckGoPage(
  results: readonly { readonly title: string; readonly url: string }[],
) {
  const rows = results.map(
    ({ title, url }) =>
      `<div class="result"><a class="result__a" href="${url}">${title}</a><a class="result__snippet">${title}</a></div>`,
  )
  return new Response(`<html><body>${rows.join('')}</body></html>`, {
    headers: { 'content-type': 'text/html' },
  })
}

/** Answers every `fetch` until the test ends with `reply`, given the request's address. */
export function stubFetch(reply: (url: string) => Response) {
  vi.stubGlobal('fetch', async (input: string | URL | Request) =>
    reply(input instanceof Request ? input.url : String(input)),
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
}

/** The text of a tool result's content. */
export function resultText(result: unknown) {
  if (typeof result !== 'object' || result === null || !('content' in result)) return ''
  const content = result.content
  return Array.isArray(content)
    ? content
        .map((part: unknown) =>
          typeof part === 'object' && part !== null && 'text' in part ? String(part.text) : '',
        )
        .join('\n')
    : ''
}

const EXA_REPLY = `event: message\ndata: ${JSON.stringify({
  result: {
    content: [{ type: 'text', text: 'Title: Bun 1.4\nURL: https://bun.sh/blog\nText: released' }],
  },
  jsonrpc: '2.0',
  id: 1,
})}\n`

/** Answers every request as Exa's keyless MCP endpoint would, and records what was sent. */
export function exaRequests() {
  const requests: { url: string; source: string | null; apiKey: string | null }[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    const url = new URL(input instanceof Request ? input.url : String(input))
    requests.push({
      url: `${url.origin}${url.pathname}`,
      source: headers.get('x-exa-source'),
      apiKey: headers.get('x-api-key'),
    })
    if (url.origin === 'https://api.exa.ai') {
      return Response.json({
        results: [{ title: 'Bun 1.4', url: 'https://bun.sh/blog', highlights: ['released'] }],
      })
    }
    return new Response(EXA_REPLY, { headers: { 'content-type': 'text/event-stream' } })
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  return requests
}

/**
 * Answers OpenAI's hosted search, at api.openai.com or the ChatGPT endpoint, and Exa's keyless
 * endpoint, and records the address of every request.
 */
export function hostedSearchRequests() {
  const requests: string[] = []
  stubFetch((address) => {
    const url = new URL(address)
    requests.push(`${url.origin}${url.pathname}`)
    if (url.origin === 'https://mcp.exa.ai') {
      return new Response(EXA_REPLY, { headers: { 'content-type': 'text/event-stream' } })
    }
    return Response.json({
      output: [
        {
          type: 'web_search_call',
          action: { sources: [{ title: 'Bun 1.4', url: 'https://bun.sh/blog' }] },
        },
        { type: 'message', content: [{ type: 'output_text', text: 'Bun 1.4 was released.' }] },
      ],
    })
  })
  return requests
}

/** The `details` of the first result of `toolName` in a session's messages. */
export function toolResultDetails(messages: readonly unknown[], toolName: string) {
  const result = toolResult(messages, toolName)
  return typeof result === 'object' && result !== null && 'details' in result
    ? result.details
    : undefined
}

/** The first result of `toolName` in a session's messages. */
export function toolResult(messages: readonly unknown[], toolName: string) {
  return messages.find(
    (message) =>
      typeof message === 'object' &&
      message !== null &&
      'role' in message &&
      message.role === 'toolResult' &&
      'toolName' in message &&
      message.toolName === toolName,
  )
}
