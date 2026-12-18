import { validateToolArguments } from '@earendil-works/pi-ai'
import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it } from 'vitest'
import { installSessionToolGateway } from '../../../session-host/session-tool-gateway'
import { buildSessionsToolPayload, createSessionsToolExtension } from '../sessions-tool-extension'
import { parseSessionsToolActionArguments } from '../sessions-tool-flat-schema'

function registeredTool() {
  let tool: ToolDefinition | undefined
  createSessionsToolExtension({
    sessionId: 'session-queen',
    runId: 'run-current',
    workingDirectory: '/repo',
    projectPath: '/repo',
  })(
    fromPartial<ExtensionAPI>({
      registerTool: (registered: ToolDefinition) => {
        tool = registered
      },
    }),
  )
  if (!tool) throw new Error('The hive tool was not registered.')
  return tool
}

/** A model's tool call as Pi handles it: prepare, validate against the declared schema, run. */
async function callAsPi(tool: ToolDefinition, args: Record<string, string | null>) {
  tool.prepareArguments?.(args)
  const validated: unknown = validateToolArguments(
    { name: tool.name, description: tool.description, parameters: tool.parameters },
    { type: 'toolCall', id: 'call-1', name: tool.name, arguments: args },
  )
  return tool.execute('call-1', validated, undefined, () => undefined, fromPartial({}))
}

describe('hive arguments of rarer actions', () => {
  let releaseGateway: (() => void) | undefined

  afterEach(() => {
    releaseGateway?.()
    releaseGateway = undefined
  })

  it('coerces strings and drops optional nulls the declared schema does not type', async () => {
    const payloads: LocalSessionCommandPayload[] = []
    releaseGateway = installSessionToolGateway(async (input) => {
      payloads.push(input.payload)
      return fromPartial({})
    })
    const tool = registeredTool()

    const results = [
      await callAsPi(tool, { action: 'list', limit: '20', cursor: null }),
      await callAsPi(tool, { action: 'queue_list', sessionId: 'session-a', includeBodies: 'true' }),
      await callAsPi(tool, { action: 'turns', sessionId: 'session-a', limit: '5', cursor: null }),
      await callAsPi(tool, {
        action: 'items',
        sessionId: 'session-a',
        limit: '5',
        afterCreatedOrder: '3',
        snapshotHeadNodeId: null,
      }),
    ]

    for (const result of results) expect(result).not.toMatchObject({ isError: true })
    expect(payloads).toHaveLength(4)
    expect(payloads[0]).toMatchObject({ request: { query: { operation: 'list', limit: 20 } } })
    expect(JSON.stringify(payloads[0])).not.toContain('cursor')
    expect(payloads[1]).toMatchObject({
      request: { query: { operation: 'queue-list', sessionId: 'session-a', includeBodies: true } },
    })
    expect(payloads[2]).toMatchObject({ request: { query: { operation: 'turns', limit: 5 } } })
    expect(payloads[3]).toMatchObject({
      request: { query: { operation: 'items', limit: 5, afterCreatedOrder: 3 } },
    })
    expect(JSON.stringify(payloads)).not.toContain('null')
  })

  /*
   * A model sent `attachmentPaths` as JSON text. Coercion wrapped the text as the array's one item,
   * so the Host opened `<chat folder>/["<chat folder>/video-brief.md"]` and the launch failed with
   * ENOENT.
   */
  it.each([
    [
      'launch',
      { projectPath: '/repo', objective: 'Make the launch videos', workspace: 'new-worktree' },
    ],
    ['spawn', { objective: 'Make the launch videos' }],
    ['message', { sessionId: 'session-a', text: 'Use these too' }],
  ])('decodes the attachments of %s sent as JSON text', (action, rest) => {
    const tool = registeredTool()
    const paths = ['/chats/marketing/video-brief.md', '/chats/marketing/plan.md']
    const args = { action, ...rest, attachmentPaths: JSON.stringify(paths) }

    const prepared: unknown = tool.prepareArguments?.(args)
    const validated: unknown = validateToolArguments(
      { name: tool.name, description: tool.description, parameters: tool.parameters },
      { type: 'toolCall', id: 'call-1', name: tool.name, arguments: { ...Object(prepared) } },
    )
    const parsed = parseSessionsToolActionArguments(validated)

    expect(parsed).toMatchObject({ attachmentPaths: paths })
    expect(
      buildSessionsToolPayload(parsed, { sessionId: 'session-queen', runId: 'run-current' }),
    ).toMatchObject({ transport: { attachmentPaths: paths } })
  })

  it('decodes JSON text only where the action takes an array, and only a JSON array', () => {
    const prepare = registeredTool().prepareArguments

    expect(
      prepare?.({ action: 'message', sessionId: 'session-a', text: '["not", "a list"]' }),
    ).toMatchObject({ text: '["not", "a list"]' })
    expect(
      prepare?.({
        action: 'message',
        sessionId: 'session-a',
        text: 'go',
        attachmentPaths: '/a.md',
      }),
    ).toMatchObject({ attachmentPaths: '/a.md' })
    expect(
      prepare?.({
        action: 'message',
        sessionId: 'session-a',
        text: 'go',
        attachmentPaths: '[/a.md',
      }),
    ).toMatchObject({ attachmentPaths: '[/a.md' })
  })

  it('still refuses a value no coercion makes valid', async () => {
    releaseGateway = installSessionToolGateway(async () => fromPartial({}))

    const result = await callAsPi(registeredTool(), { action: 'list', limit: 'twenty' })

    expect(result).toMatchObject({ isError: true })
    expect(JSON.stringify(result.content)).toContain(
      'limit: \\"twenty\\" is not accepted by list. Expected: integer 1..200.',
    )
  })
})
