/**
 * A minimal stdio MCP server for the Pi main bundle smoke: newline-delimited JSON-RPC with one
 * `echo` tool. scripts/pi-main-bundle-smoke.ts builds it beside the smoke bundle as
 * `PI_MAIN_BUNDLE_SMOKE_MCP_SERVER_FILE_NAME`, and the smoke entry starts it by path.
 */
import { createInterface } from 'node:readline'

const METHOD_NOT_FOUND = -32601

function field(value: unknown, key: string) {
  const found: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
  return found
}

function reply(message: object) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function result(method: unknown, params: unknown) {
  if (method === 'initialize') {
    return {
      protocolVersion: field(params, 'protocolVersion'),
      capabilities: { tools: {} },
      serverInfo: { name: 'smoke', version: '1.0.0' },
    }
  }
  if (method === 'tools/list') {
    return {
      tools: [
        {
          name: 'echo',
          description: 'Echo text back',
          inputSchema: {
            type: 'object',
            properties: { text: { type: 'string' } },
            required: ['text'],
          },
        },
      ],
    }
  }
  if (method === 'tools/call') {
    const text = field(field(params, 'arguments'), 'text')
    return { content: [{ type: 'text', text: `echo:${String(text)}` }] }
  }
  if (method === 'ping') return {}
  return undefined
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const message: unknown = JSON.parse(line)
  const id = field(message, 'id')
  if (id === undefined) return
  const answer = result(field(message, 'method'), field(message, 'params'))
  if (answer === undefined) {
    reply({ jsonrpc: '2.0', id, error: { code: METHOD_NOT_FOUND, message: 'Method not found' } })
  } else {
    reply({ jsonrpc: '2.0', id, result: answer })
  }
})
