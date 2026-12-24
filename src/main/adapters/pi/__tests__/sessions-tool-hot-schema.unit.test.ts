import { validateToolArguments } from '@earendil-works/pi-ai'
import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { SessionCapability } from '@shared/types/session-capability'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { createSessionsToolExtension } from '../sessions-tool-extension'
import { hiveHelpText } from './hive-help.test-utils'

const WORKER_CAPABILITIES: readonly SessionCapability[] = [
  'sessions:discover',
  'sessions:read',
  'sessions:spawn',
  'sessions:message',
  'sessions:steer',
  'sessions:interrupt',
  'sessions:queue',
  'sessions:report',
  'delegations:read',
  'delegations:contribute',
  'delegations:review',
]

function register(capabilities?: readonly SessionCapability[]) {
  let tool: ToolDefinition | undefined
  createSessionsToolExtension({
    sessionId: 'session-queen',
    runId: 'run-current',
    workingDirectory: '/repo',
    projectPath: '/repo',
    ...(capabilities ? { sessionCapabilities: capabilities } : {}),
  })(
    fromPartial<ExtensionAPI>({
      registerTool: (registered: ToolDefinition) => {
        tool = registered
      },
    }),
  )
  if (!tool) throw new Error('hive tool was not registered')
  return tool
}

function schemaOf(tool: ToolDefinition) {
  return fromAny<
    {
      properties: {
        action?: { enum?: unknown[] }
        agent?: { description?: string; type?: unknown }
        target?: unknown
        timeoutMs?: unknown
      }
    },
    unknown
  >(structuredClone(tool.parameters))
}

/** What Pi does with a model's tool call before the tool runs. */
function piValidates(tool: ToolDefinition, args: Record<string, string>) {
  return validateToolArguments(
    { name: tool.name, description: tool.description, parameters: tool.parameters },
    { type: 'toolCall', id: 'call-1', name: tool.name, arguments: args },
  )
}

describe('hive two-tier schema', () => {
  it('names every permitted action and help, but types only the hot actions', () => {
    const schema = schemaOf(register())

    expect(schema.properties.action?.enum).toEqual(expect.arrayContaining(['rename', 'spawn']))
    expect(schema.properties.action?.enum?.at(-1)).toBe('help')
    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining(['objective', 'sessionIds', 'delegationId', 'target', 'topic']),
    )
    // Properties only rarer actions use are described by help, not declared.
    for (const rare of ['query', 'catalogScope', 'scheduleKind', 'destinationPath', 'claims']) {
      expect(schema.properties).not.toHaveProperty(rare)
    }
    expect(JSON.stringify(schema)).not.toContain('"const"')
  })

  it('declares spawn’s agent with a description that points at the definitions', () => {
    const { agent } = schemaOf(register()).properties

    expect(agent).toMatchObject({ type: 'string' })
    expect(agent?.description).toMatch(/available_agents or agent_definitions_list/)
    expect(agent?.description).toMatch(/give it only the task, not the role/)
  })

  it('declares a union of object shapes as one object, so report stays short', () => {
    const { target } = schemaOf(register()).properties
    expect(target).toMatchObject({ type: 'object' })
    expect(target).not.toHaveProperty('anyOf')
  })

  // Regression: waggle_wait's shorter bound made `timeoutMs` a union of two integers, about 20
  // o200k tokens on every root Session's first request (#734 took the Queen's over its budget).
  it('declares integers that differ only in bounds as one integer with the widest', () => {
    const { timeoutMs } = schemaOf(register()).properties
    expect(timeoutMs).toEqual({
      type: 'integer',
      minimum: 0,
      maximum: 1_800_000,
      description: 'Required for wait.',
    })
  })

  it('leaves string bounds and distinct items to the full contract check', async () => {
    const tool = register()
    const declared = JSON.stringify(schemaOf(tool))

    for (const keyword of ['minLength', 'maxLength', 'pattern', 'uniqueItems']) {
      expect(declared).not.toContain(`"${keyword}"`)
    }
    // Limits a model plans a call around stay declared.
    expect(declared).toContain('"maxItems":8')
    expect(declared).toContain('"maximum":1800000')
    const blank = { action: 'spawn', objective: '' }
    expect(piValidates(tool, blank)).toEqual(blank)
    const result = await tool.execute(
      'blank-objective',
      blank,
      undefined,
      undefined,
      fromPartial({}),
    )
    expect(result).toMatchObject({ isError: true })
    expect(JSON.stringify(result.content)).toContain('Expected: non-empty string')
  })

  it('lets Pi pass a rarer action with undeclared parameters on to the full contract check', async () => {
    const tool = register()
    const args = { action: 'rename', sessionId: 'session-a', title: 'Renamed' }

    expect(piValidates(tool, args)).toEqual(args)
    // A shared property keeps the union of its schemas: create's workspace is not spawn's.
    expect(() => piValidates(tool, { action: 'create', workspace: 'current' })).not.toThrow()
  })

  it('keeps only the essential rules in the system prompt and points at help', () => {
    const guidelines = register().promptGuidelines ?? []

    expect(guidelines.join('\n')).toContain('hive({ action: "help" })')
    expect(guidelines.join('\n')).toMatch(/timeoutMs ≤ 270000 per wait call/)
    expect(guidelines.join('\n')).not.toMatch(/Heartbeat|snapshotManifest/)
    // History search must not need a help call (#622 decision 1): its options are always visible.
    expect(guidelines.join('\n')).toMatch(/search finds past Sessions .*catalogScope all/)
    expect(guidelines.length).toBeLessThanOrEqual(9)
  })

  it('returns every action with its parameters and every rule from help, without the Host', async () => {
    const text = await hiveHelpText(register(WORKER_CAPABILITIES))

    expect(text).toMatch(/- spawn\(objective\*, /)
    expect(text).toMatch(/- rename|- delegation_claim\(delegationId\*/)
    expect(text).toContain('Hive rules:')
    expect(text).toMatch(/catalogScope project/)
    expect(text).not.toMatch(/- launch\(/)
  })

  it('says verbose keeps the envelope under the same cap, not that it lifts the cap', async () => {
    const text = await hiveHelpText(register())

    expect(text).not.toMatch(/whole response/)
    expect(text).toMatch(
      /verbose: true keeps the response envelope and item metadata, under the same cap/,
    )
  })

  it('returns one action schema with its required properties for a topic', async () => {
    const help: unknown = JSON.parse(await hiveHelpText(register(), 'delegation_claim'))

    expect(help).toMatchObject({
      action: 'delegation_claim',
      parameters: { type: 'object', required: expect.arrayContaining(['delegationId', 'claims']) },
    })
  })

  it('refuses help for an action outside the grant', async () => {
    const tool = register(WORKER_CAPABILITIES)
    const result = await tool.execute(
      'help-call',
      { action: 'help', topic: 'launch' },
      undefined,
      undefined,
      fromPartial({}),
    )
    expect(result).toMatchObject({ isError: true })
  })

  it('passes help through the capability check before validation', () => {
    expect(register(WORKER_CAPABILITIES).prepareArguments?.({ action: 'help' })).toEqual({
      action: 'help',
    })
  })
})
