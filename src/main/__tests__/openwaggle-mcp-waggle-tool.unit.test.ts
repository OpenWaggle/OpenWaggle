import os from 'node:os'
import type { SessionCapability } from '@shared/types/session-capability'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { OpenWaggleMcpServer } from '../openwaggle-mcp-server-policy'
import { LocalSessionClientProtocolError } from '../session-host/local-session-client-protocol-error'

vi.mock('../session-host/local-session-paths', () => ({
  prepareLocalSessionHostPaths: vi.fn(async () => ({})),
  refreshLocalSessionHostEndpoint: vi.fn(async () => ({})),
  resolveLocalSessionHostPaths: vi.fn(() => ({})),
}))

import { registerOpenWaggleWaggleTool } from '../openwaggle-mcp-waggle-tool'
import type { McpSessionHostExecutor } from '../openwaggle-mcp-session-tool-v2'

const PROJECT = process.cwd()

function register(
  grants: readonly SessionCapability[],
  execute: McpSessionHostExecutor,
  workspaceRoots: readonly string[] = [PROJECT],
) {
  const registerTool = vi.fn()
  registerOpenWaggleWaggleTool(
    fromPartial<OpenWaggleMcpServer>({ registerTool }),
    {
      transport: 'stdio',
      grants: new Set(grants),
      workspaceRoots: [...workspaceRoots],
      sessionIds: new Set(),
      identity: { kind: 'owner', label: 'test', authorizationCeiling: 'ask-for-approval' },
      userDataRoot: '/user-data',
      version: 'test',
    },
    execute,
  )
  const call = registerTool.mock.calls[0]
  const handler: unknown = call?.[2]
  return {
    registered: registerTool.mock.calls.length > 0,
    definition: call?.[1],
    call: (input: object) => {
      if (typeof handler !== 'function') throw new Error('No tool handler was registered.')
      return handler(input)
    },
  }
}

const startedResponse = {
  contract: 'parallel-waggle-v1',
  response: {
    contractVersion: 1,
    requestId: 'request-1',
    operation: 'run',
    outcome: { effect: 'started', groupId: 'group-1', group: null, createdSessionIds: [] },
  },
} as const

const rejectedResponse = {
  contract: 'parallel-waggle-v1',
  response: {
    contractVersion: 1,
    requestId: 'request-1',
    operation: 'run',
    outcome: {
      effect: 'rejected',
      code: 'models-required',
      kind: 'usage',
      message: 'Name models with --models or --lineup, or set a default lineup',
    },
  },
} as const

describe('openwaggle_waggle (v1.1, ADR 0106)', () => {
  it('is offered only with the grants of launching a Session, and advertises what the grants allow', () => {
    const execute = vi.fn()
    expect(register(['sessions:discover'], execute).registered).toBe(false)
    expect(register(['sessions:create'], execute).registered).toBe(false)
    const tool = register(['sessions:create', 'sessions:start', 'sessions:read'], execute)
    expect(tool.registered).toBe(true)
    expect(tool.definition.description).toContain('same name (run, wait, read, fuse).')
  })

  it('sends a run to the Session Host as parallel-waggle-v1 and returns the response at once', async () => {
    const execute = vi.fn<McpSessionHostExecutor>(async () => fromPartial(startedResponse))
    const tool = register(['sessions:create', 'sessions:start'], execute)
    const result = await tool.call({
      operation: 'run',
      prompt: 'Fix the bug',
      projectPath: PROJECT,
      models: [{ model: 'anthropic/claude-sonnet-5-5' }, { model: 'openai/gpt-5.4' }],
    })
    expect(result.structuredContent).toEqual(startedResponse.response)
    expect(execute).toHaveBeenCalledOnce()
    expect(execute.mock.calls[0]?.[0]).toMatchObject({
      contract: 'parallel-waggle-v1',
      request: {
        contractVersion: 1,
        command: { operation: 'run', prompt: 'Fix the bug', projectPath: PROJECT },
      },
    })
  })

  it('names the grant a call needs, before the Session Host is asked', async () => {
    const execute = vi.fn<McpSessionHostExecutor>()
    const tool = register(['sessions:create', 'sessions:start'], execute)
    await expect(tool.call({ operation: 'read', groupId: 'group-1' })).rejects.toThrow(
      'capability_denied (authorization): This MCP server was started without --grant sessions:read, which read needs.',
    )
    expect(execute).not.toHaveBeenCalled()
  })

  it('refuses a project outside the workspace grant', async () => {
    const execute = vi.fn<McpSessionHostExecutor>()
    const tool = register(['sessions:create', 'sessions:start'], execute)
    await expect(
      tool.call({ operation: 'run', prompt: 'x', projectPath: os.tmpdir() }),
    ).rejects.toThrow(/target_scope_denied \(authorization\)/)
    const none = register(['sessions:create', 'sessions:start'], execute, [])
    await expect(
      none.call({ operation: 'run', prompt: 'x', projectPath: PROJECT }),
    ).rejects.toThrow(
      'target_scope_denied (authorization): Starting a Parallel Waggle requires an explicit MCP workspace grant.',
    )
    expect(execute).not.toHaveBeenCalled()
  })

  it('turns a rejected outcome into a tool error that starts with its code and kind', async () => {
    const tool = register(
      ['sessions:create', 'sessions:start'],
      vi.fn<McpSessionHostExecutor>(async () => fromPartial(rejectedResponse)),
    )
    await expect(
      tool.call({ operation: 'run', prompt: 'x', projectPath: PROJECT }),
    ).rejects.toThrow(
      'models-required (usage): Name models with --models or --lineup, or set a default lineup',
    )
  })

  it('names the kind of a refusal the Session Host throws', async () => {
    const tool = register(
      ['sessions:create', 'sessions:start', 'sessions:discover'],
      vi.fn<McpSessionHostExecutor>(async () => {
        throw new LocalSessionClientProtocolError('capability_denied', 'No.', {
          errorKind: 'authorization',
        })
      }),
    )
    await expect(tool.call({ operation: 'list' })).rejects.toThrow(
      'capability_denied (authorization): No.',
    )
  })
})
