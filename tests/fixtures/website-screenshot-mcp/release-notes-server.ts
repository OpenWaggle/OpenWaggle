// A complete stdio MCP server in one file, with no dependencies: newline-delimited JSON-RPC that
// answers `initialize`, `tools/list` and `tools/call`, so Check connection lists real tools. The
// website screenshots install it as release-notes-mcp.mjs (scripts/website-screenshot-mcp-fixture.ts);
// it is written without type syntax, so it is installed as is.
import { createInterface } from 'node:readline'

const tools = [
  {
    name: 'list_releases',
    description: 'List published releases, newest first.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    name: 'get_release_notes',
    description: 'Read the notes of one release by its version.',
    inputSchema: {
      type: 'object',
      properties: { version: { type: 'string' } },
      required: ['version'],
    },
  },
  {
    name: 'draft_release_notes',
    description: 'Draft notes for the next release from merged pull requests.',
    inputSchema: { type: 'object', properties: { since: { type: 'string' } } },
  },
]

const send = (message = {}) => {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() === '') return
  const request = JSON.parse(line)
  if (request.id === undefined) return
  if (request.method === 'initialize') {
    send({
      id: request.id,
      result: {
        protocolVersion: request.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'release-notes', version: '1.0.0' },
      },
    })
  } else if (request.method === 'tools/list') {
    send({ id: request.id, result: { tools } })
  } else if (request.method === 'tools/call') {
    send({
      id: request.id,
      result: { content: [{ type: 'text', text: 'v1.0.0: first stable release.' }] },
    })
  } else {
    send({ id: request.id, error: { code: -32601, message: 'Method not found' } })
  }
})
