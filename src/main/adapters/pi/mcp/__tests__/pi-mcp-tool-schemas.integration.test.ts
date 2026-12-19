import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  createAgentSession,
  createMcpExtension,
  DefaultResourceLoader,
  type ExtensionAPI,
  SessionManager,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import { type ToolCall, validateToolArguments } from '@earendil-works/pi-ai'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it } from 'vitest'
import { McpSessionConnectionPool } from '../../../mcp/pool/mcp-session-connection-pool'
import { providerToolPayloads } from '../../__tests__/provider-tool-payload.test-utils'
import { providerToolSchemaViolations } from '../../provider-tool-parameter-schema'
import { openWaggleMcpConnectionHooks } from '../mcp-session-context'
import { openPiMcpUpstream } from '../pi-mcp-upstream'
import { mcpStdioServerArgs } from '../../../../test-support/script-fixtures'

const pools: McpSessionConnectionPool[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.closeAll()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function waitFor<T>(read: () => T | undefined, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  let value = read()
  while (value === undefined) {
    if (Date.now() > deadline) throw new Error('Timed out')
    await new Promise((resolve) => setTimeout(resolve, 50))
    value = read()
  }
  return value
}

/** Starts a Pi session with the server exposed directly and returns the tool Pi registered. */
async function registeredTool(name: 'find' | 'screenshot') {
  const agentDir = mkdtempSync(path.join(tmpdir(), 'ow-mcp-schema-'))
  dirs.push(agentDir)
  const pool = new McpSessionConnectionPool({ hooks: openWaggleMcpConnectionHooks })
  pools.push(pool)
  const entry = {
    name: 'union',
    config: { command: process.execPath, args: mcpStdioServerArgs('union') },
  }
  let tools: ExtensionAPI['getAllTools'] = () => []
  const resourceLoader = new DefaultResourceLoader({
    cwd: agentDir,
    agentDir,
    noSkills: true,
    extensionFactories: [
      createMcpExtension({
        loadConfig: () => ({
          servers: [
            {
              ...entry,
              config: { ...entry.config, exposure: 'direct' },
              source: 'test',
              scope: 'global',
            },
          ],
          errors: [],
        }),
        createTransport: () =>
          pool.lease('s1', {
            name: 'union',
            fingerprint: 'v1',
            open: () =>
              openPiMcpUpstream({
                entry: { ...entry, source: 'test' },
                transport: 'stdio',
                cwd: agentDir,
                authProvider: undefined,
              }),
          }),
        startupWaitMs: 1_500,
      }),
      (api) => {
        tools = () => api.getAllTools()
      },
    ],
  })
  await resourceLoader.reload()
  const { session } = await createAgentSession({
    cwd: agentDir,
    agentDir,
    resourceLoader,
    sessionManager: SessionManager.inMemory(),
  })
  try {
    await session.bindExtensions({})
    return await waitFor(() => tools().find((tool) => tool.name === `mcp__union__${name}`))
  } finally {
    session.dispose()
  }
}

describe('MCP tool schemas Pi registers through the transport layer', () => {
  it('reach Bedrock and OpenAI with an object root when the server sends a root anyOf', async () => {
    const tool = await registeredTool('find')
    const payloads = await providerToolPayloads([
      fromPartial<ToolDefinition>({
        name: tool.name,
        description: 'find',
        parameters: tool.parameters,
      }),
    ])

    expect(providerToolSchemaViolations(payloads.bedrock.get(tool.name))).toEqual([])
    expect(providerToolSchemaViolations(payloads.openai.get(tool.name))).toEqual([])
    expect(payloads.openai.get(tool.name)).toMatchObject({
      type: 'object',
      properties: { id: { type: 'string' }, query: { type: 'string' } },
    })
  })

  it('let a call leave out a property the server requires but gives a default (#586)', async () => {
    const tool = await registeredTool('screenshot')
    const call = (args: ToolCall['arguments']) => () =>
      validateToolArguments(
        { name: tool.name, description: 'screenshot', parameters: tool.parameters },
        { type: 'toolCall', id: 'call-1', name: tool.name, arguments: args },
      )

    expect(tool.parameters).toMatchObject({ required: ['filename'] })
    expect(call({ filename: 'page.png' })()).toEqual({ filename: 'page.png' })
    expect(call({ scale: 'device' })).toThrow(/filename/)
  })
})
