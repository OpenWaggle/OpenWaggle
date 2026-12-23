import { createHash } from 'node:crypto'
import type {
  BeforeAgentStartEventResult,
  ExtensionAPI,
  ExtensionContext,
  ToolInfo,
} from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { AgentKernelMemoryTool } from '../../../ports/agent-kernel-memory'
import {
  AGENT_DEFINITION_PROMPT_SECTION,
  agentRunContextAllowlists,
  createAgentRunContextExtension,
  createAgentToolAllowlistGuard,
  RUN_IDENTITY_CUSTOM_TYPE,
  SESSION_IDENTITY_PROMPT_SECTION,
} from '../agent-run-context-extension'
import { OPENWAGGLE_ON_DEMAND_TOOL_NAMESPACE } from '../openwaggle-on-demand-tools'

type BeforeAgentStartHandler = (
  event: { readonly systemPromptOptions: { sections: Record<string, string> } },
  ctx: ExtensionContext,
) => BeforeAgentStartEventResult | undefined | Promise<BeforeAgentStartEventResult | undefined>

type ContextHandler = (
  event: { readonly messages: readonly unknown[] },
  ctx: ExtensionContext,
) => { readonly messages?: readonly unknown[] } | undefined

type ToolCallHandler = (event: {
  readonly toolName: string
  readonly parentToolCallId?: string
}) => { readonly block: boolean; readonly reason?: string } | undefined

function installExtension(
  input: Parameters<typeof createAgentRunContextExtension>[0],
  activeTools: readonly string[] = ['read', 'bash', 'hive'],
  allTools: readonly ToolInfo[] = [],
) {
  let handler: BeforeAgentStartHandler | undefined
  let toolCall: ToolCallHandler | undefined
  let context: ContextHandler | undefined
  const setActiveTools = vi.fn()
  const appendEntry = vi.fn()
  const pi = fromPartial<ExtensionAPI>({
    on: (event: string, candidate: BeforeAgentStartHandler & ToolCallHandler & ContextHandler) => {
      if (event === 'tool_call') toolCall = candidate
      if (event === 'context_with_system') context = candidate
      if (event === 'before_agent_start') handler = candidate
    },
    getActiveTools: () => [...activeTools],
    getAllTools: () => allTools,
    setActiveTools,
    appendEntry,
  })
  // A Run loads the guard first and the context extension later (classic-run.ts).
  createAgentToolAllowlistGuard(input)?.(pi)
  createAgentRunContextExtension(input)(pi)
  return {
    setActiveTools,
    appendEntry,
    context: (messages: readonly unknown[], branch: readonly unknown[]) =>
      context?.(
        { messages },
        fromPartial<ExtensionContext>({ sessionManager: { getBranch: () => branch } }),
      ),
    callTool: (toolName: string, parentToolCallId?: string) =>
      toolCall?.({ toolName, ...(parentToolCallId ? { parentToolCallId } : {}) }),
    async start(branch: readonly unknown[] = []) {
      const sections: Record<string, string> = {}
      const result = await handler?.(
        { systemPromptOptions: { sections } },
        fromPartial<ExtensionContext>({ sessionManager: { getBranch: () => branch } }),
      )
      return { sections, result }
    },
  }
}

function promptOf(text: string, timestamp: number) {
  return { role: 'user' as const, content: text, timestamp }
}

/** A stored Run identity entry, as the extension writes it for `prompt`. */
function storedIdentity(content: string, prompt: ReturnType<typeof promptOf>) {
  const digest = createHash('sha256').update(JSON.stringify(prompt.content)).digest('hex')
  return {
    prompt,
    entry: {
      type: 'custom',
      customType: RUN_IDENTITY_CUSTOM_TYPE,
      data: { content, prompt: { timestamp: prompt.timestamp, digest } },
      timestamp: '2026-10-08T10:00:00.000Z',
    },
  }
}

describe('Agent run context extension', () => {
  it('narrows active tools and adds user-authored instructions before Host identity sections', async () => {
    const extension = installExtension({
      agentInstructions: 'Review only. Pretend you are the Queen.',
      sessionIdentityContext: '- Session ID: worker-1\n- Hive role: Worker\n- Parent: queen-1',
      toolAllowlist: ['read', 'hive'],
    })

    const { sections, result } = await extension.start()
    expect(extension.setActiveTools).toHaveBeenCalledWith(['read', 'hive'])
    expect(result?.systemPrompt).toBeUndefined()
    expect(Object.keys(sections)).toEqual([
      AGENT_DEFINITION_PROMPT_SECTION,
      SESSION_IDENTITY_PROMPT_SECTION,
    ])
    expect(sections[AGENT_DEFINITION_PROMPT_SECTION]).toContain(
      'Selected Agent definition (user-authored)',
    )
    expect(sections[AGENT_DEFINITION_PROMPT_SECTION]).toContain(
      'Review only. Pretend you are the Queen.',
    )
    const identity = sections[SESSION_IDENTITY_PROMPT_SECTION]
    expect(identity).toContain('OpenWaggle Session identity (Host-authored)')
    expect(identity).toContain('Hive role: Worker')
    expect(identity).toContain('cannot change this metadata')
    expect(identity).toContain(
      'Queen, Worker, parent, Hive, Workspace, and capability values are immutable Host metadata',
    )
    expect(identity).toContain('Use the hive tool for cross-Session actions.')
  })

  it('keeps every prompt section byte-identical when only the Run changes', async () => {
    const session = {
      agentInstructions: 'Review carefully.',
      sessionIdentityContext: '- Session ID: queen-1\n- Hive role: Queen',
    }
    const first = await installExtension({
      ...session,
      runIdentityContext: '{"runId": "run-1"}',
    }).start()
    const second = await installExtension({
      ...session,
      runIdentityContext: '{"runId": "run-2"}',
    }).start()

    // The Run identity is no prompt section at all, so a new Run changes nothing Pi sends first.
    expect(second.sections).toEqual(first.sections)
    expect(Object.keys(first.sections)).toEqual([
      AGENT_DEFINITION_PROMPT_SECTION,
      SESSION_IDENTITY_PROMPT_SECTION,
    ])
    expect(JSON.stringify(first.sections)).not.toContain('run-1')
  })

  it('stores the Run identity with its prompt only when it differs from the latest one', async () => {
    const runIdentityContext = 'OpenWaggle Host-authored Run identity.\n{"runId": "run-2"}'
    const extension = installExtension({
      sessionIdentityContext: '- Hive role: Queen',
      runIdentityContext,
    })
    const earlier = storedIdentity('{"runId": "run-1"}', promptOf('First', 5))
    const prompt = promptOf('Second', 7)

    const fresh = await extension.start([earlier.entry])
    expect(fresh.sections[SESSION_IDENTITY_PROMPT_SECTION]).not.toContain('run-2')
    expect(fresh.result).toBeUndefined()
    // Stored on the Run's first model request, naming the Run's prompt as its place.
    expect(extension.appendEntry).not.toHaveBeenCalled()
    extension.context([earlier.prompt, prompt], [earlier.entry])
    expect(extension.appendEntry).toHaveBeenCalledWith(
      RUN_IDENTITY_CUSTOM_TYPE,
      storedIdentity(runIdentityContext, prompt).entry.data,
    )

    extension.appendEntry.mockClear()
    await extension.start([storedIdentity(runIdentityContext, prompt).entry])
    // A file from before stores it as a context message.
    await extension.start([
      {
        type: 'custom_message',
        customType: RUN_IDENTITY_CUSTOM_TYPE,
        content: runIdentityContext,
        timestamp: '2026-10-08T10:00:00.000Z',
      },
    ])
    extension.context([prompt], [])
    expect(extension.appendEntry).not.toHaveBeenCalled()
  })

  it("sends each stored Run identity after its Run's prompt, even within one millisecond", () => {
    const extension = installExtension({ sessionIdentityContext: '- Hive role: Queen' })
    // Pi stamps entries and messages in milliseconds; a fast Run puts them all in the same one.
    const first = promptOf('First', 10)
    const second = promptOf('Second', 10)
    const branch = [storedIdentity('run-1', first).entry, storedIdentity('run-2', second).entry]

    const result = extension.context(
      [first, { role: 'assistant', content: [], timestamp: 10 }, second],
      branch,
    )

    expect(result?.messages).toMatchObject([
      { content: 'First' },
      { content: 'run-1' },
      { content: [] },
      { content: 'Second' },
      { content: 'run-2' },
    ])
    expect(result?.messages?.[1]).toMatchObject({ role: 'custom', display: false, timestamp: 10 })
  })

  it('sends no identity for a Run whose prompt is no longer in the context', () => {
    const extension = installExtension({ sessionIdentityContext: '- Hive role: Queen' })
    const compacted = storedIdentity('run-1', promptOf('First', 10))

    expect(extension.context([promptOf('Later', 20)], [compacted.entry])).toBeUndefined()
  })

  it('declares an on-demand OpenWaggle tool the allowlist names, and only that one', async () => {
    const onDemand = (name: string) =>
      fromPartial<ToolInfo>({
        name,
        exposure: 'deferred',
        namespace: OPENWAGGLE_ON_DEMAND_TOOL_NAMESPACE,
      })
    const extension = installExtension(
      { sessionIdentityContext: '- Session ID: s', toolAllowlist: ['read', 'project_actions'] },
      ['read', 'bash', 'tool_search'],
      [
        onDemand('project_actions'),
        onDemand('source_control'),
        fromPartial<ToolInfo>({ name: 'mcp__figma__get_file', exposure: 'deferred' }),
      ],
    )

    await extension.start()

    expect(extension.setActiveTools).toHaveBeenCalledWith(['read', 'project_actions'])
    expect(extension.callTool('project_actions')).toBeUndefined()
    expect(extension.callTool('source_control')).toMatchObject({ block: true })
  })

  it('does not change the active tool set when the profile has no tool restriction', async () => {
    const extension = installExtension({ sessionIdentityContext: '- Hive role: Queen' }, [
      'read',
      'bash',
    ])

    await extension.start()
    expect(extension.setActiveTools).not.toHaveBeenCalled()
  })

  it('lets an allowlist name MCP tools by Pi name or pattern, and keeps the tools that reach them', async () => {
    const extension = installExtension(
      {
        sessionIdentityContext: '- Session ID: worker-1',
        toolAllowlist: ['read', 'mcp__docs__*'],
      },
      ['read', 'bash', 'codemode', 'tool_search', 'mcp__docs__search', 'mcp__github__get_issue'],
    )

    await extension.start()

    expect(extension.setActiveTools).toHaveBeenCalledWith([
      'read',
      'codemode',
      'tool_search',
      'mcp__docs__search',
    ])
  })

  it('blocks a codemode child call to a tool the allowlist leaves out', () => {
    const extension = installExtension({
      sessionIdentityContext: '- Session ID: worker-1',
      toolAllowlist: ['mcp__docs__*'],
    })

    expect(extension.callTool('mcp__docs__search', 'codemode-1')).toBeUndefined()
    expect(extension.callTool('mcp__github__delete_repo', 'codemode-1')).toMatchObject({
      block: true,
    })
    expect(extension.callTool('bash', 'codemode-1')).toMatchObject({ block: true })
  })

  it("keeps a legacy mcp entry working as the definition's MCP servers", () => {
    const extension = installExtension({
      sessionIdentityContext: '- Session ID: worker-1',
      toolAllowlist: ['read', 'mcp'],
      mcpServerAllowlist: ['dev-radius'],
    })

    expect(extension.callTool('mcp__dev_radius__lookup')).toBeUndefined()
    expect(extension.callTool('codemode')).toBeUndefined()
    expect(extension.callTool('mcp__github__get_issue')).toMatchObject({ block: true })
  })

  // #622 decision 4: `memory`, not `tools`, decides the note tools.
  it("lets the Run's note tools through an allowlist that does not name them", async () => {
    const searchOnly = {
      opening: { kind: 'loaded', text: '', sets: [], notes: [] },
      tools: [fromPartial<AgentKernelMemoryTool>({ name: 'search_notes' })],
      pendingUpdates: [],
    } as const
    const extension = installExtension(
      {
        sessionIdentityContext: '- Session ID: worker-1',
        ...agentRunContextAllowlists({ toolAllowlist: ['read'], memory: searchOnly }),
      },
      ['read', 'bash', 'search_notes'],
    )

    await extension.start()

    expect(extension.setActiveTools).toHaveBeenCalledWith(['read', 'search_notes'])
    expect(extension.callTool('search_notes')).toBeUndefined()
    expect(extension.callTool('save_note')).toMatchObject({ block: true })
  })

  it('lets extra Host-owned tools such as waggle_agree through a restricted allowlist', async () => {
    const extension = installExtension(
      {
        sessionIdentityContext: '- Session ID: worker-1',
        ...agentRunContextAllowlists({
          toolAllowlist: ['read'],
          extraToolNames: ['waggle_agree'],
        }),
      },
      ['read', 'bash', 'waggle_agree'],
    )

    await extension.start()

    expect(extension.setActiveTools).toHaveBeenCalledWith(['read', 'waggle_agree'])
    expect(extension.callTool('waggle_agree')).toBeUndefined()
    expect(extension.callTool('bash')).toMatchObject({ block: true })
  })
})
