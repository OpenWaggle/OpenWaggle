import { fromAny } from '@total-typescript/shoehorn'
import { Type } from 'typebox'
import { Check } from 'typebox/value'
import { describe, expect, it } from 'vitest'
import { sessionsToolSchemaForCapabilities } from '../sessions-tool-capability-schema'
import {
  assertSessionsToolActionArguments,
  flattenSessionsToolParameters,
  parseSessionsToolActionArguments,
  sessionsToolParameterVariants,
  variantActionName,
} from '../sessions-tool-flat-schema'
import { invalidHiveArgumentsMessage } from '../sessions-tool-argument-errors'
import type { SessionsToolParameters } from '../sessions-tool-parameters'

// The runtime receives whatever arguments survived provider parsing, so the fixtures below
// are intentionally incomplete relative to the static union type.
const asParams = (value: unknown) => fromAny<SessionsToolParameters, unknown>(value)

// The schema carries TypeBox symbols; serialize to a plain object to inspect its shape.
function schemaShape(schema: unknown) {
  return fromAny<
    {
      type?: string
      anyOf?: unknown[]
      properties?: {
        action?: unknown
        objective?: { description?: string }
        sessionId?: unknown
        projectPath?: { description?: string }
      }
      required?: string[]
    },
    unknown
  >(structuredClone(schema))
}

// Issue #218: GLM via OpenRouter silently emits `{}` tool arguments when the tool's
// parameter schema is a root-level anyOf union. The registered schema must stay flat.
describe('hive tool flattened schema', () => {
  it('flattens the full variant list into a single object schema', () => {
    const shape = schemaShape(flattenSessionsToolParameters(sessionsToolParameterVariants))

    expect(shape.type).toBe('object')
    expect(shape.anyOf).toBeUndefined()
    expect(shape.properties?.action).toBeDefined()
    expect(shape.properties?.objective).toBeDefined()
    expect(shape.properties?.sessionId).toBeDefined()
  })

  it('still accepts valid action arguments against the union contract', () => {
    const schema = flattenSessionsToolParameters(sessionsToolParameterVariants)

    expect(Check(schema, { action: 'list' })).toBe(true)
    expect(Check(schema, { action: 'spawn', objective: 'test' })).toBe(true)
    expect(Check(schema, { action: 'bogus_action' })).toBe(false)
  })

  it('rejects calls that miss a variant-required field with a per-action error', () => {
    expect(() =>
      assertSessionsToolActionArguments(asParams({ action: 'spawn', objective: 'test' })),
    ).not.toThrow()

    expect(() => assertSessionsToolActionArguments(asParams({ action: 'spawn' }))).toThrow(
      /^objective: required by spawn\./,
    )
    expect(() =>
      assertSessionsToolActionArguments(asParams({ action: 'search', query: 'queen' })),
    ).not.toThrow()
    expect(() => assertSessionsToolActionArguments(asParams({ action: 'search' }))).toThrow(
      /^query: required by search\./,
    )
  })

  it('names the actions that require a property the flat schema leaves optional', () => {
    const shape = schemaShape(flattenSessionsToolParameters(sessionsToolParameterVariants))
    const projectPath = shape.properties?.projectPath

    expect(shape.properties?.objective?.description).toBe('Required for launch, spawn.')
    // Optional for every action, so it names none; its own description explains catalogScope.
    expect(projectPath?.description).not.toContain('Required for')
    expect(projectPath?.description).toContain('only with catalogScope project')
    expect(shape.required).toEqual(['action'])
  })

  it('names only permitted actions in the required notes of a capability-filtered schema', () => {
    const shape = schemaShape(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:discover', 'sessions:read', 'sessions:spawn'],
        modelMultiAgentEnabled: true,
      }),
    )
    expect(shape.properties?.objective?.description).toBe('Required for spawn.')
  })

  it('keeps TypeBox internal keys out of the serialized provider schema', () => {
    const serialized = JSON.stringify(flattenSessionsToolParameters(sessionsToolParameterVariants))

    // Providers that reject unknown JSON Schema keywords would refuse the whole tool.
    expect(serialized).not.toMatch(/"~[A-Za-z]+"/)
  })

  it('still validates optional described properties after flattening', () => {
    const flat = flattenSessionsToolParameters(sessionsToolParameterVariants)

    expect(Check(flat, { action: 'launch', objective: 'Fix it' })).toBe(true)
    expect(Check(flat, { action: 'launch', objective: '' })).toBe(false)
  })

  it('enforces required fields for actions that share one parameter variant', () => {
    expect(() => assertSessionsToolActionArguments(asParams({ action: 'archive' }))).toThrow(
      /^sessionId: required by archive\./,
    )
    expect(() =>
      assertSessionsToolActionArguments(asParams({ action: 'unarchive', sessionId: 'session-a' })),
    ).not.toThrow()
  })

  it('rejects unknown actions instead of passing them to the payload builders', () => {
    expect(() =>
      assertSessionsToolActionArguments(asParams({ action: '__no_permitted_actions__' })),
    ).toThrow(/Unknown hive action/)
  })
})

// Issue #582: the flat schema merges every action's values, so an action refused one it offered,
// and the refusal was raw TypeBox output ("must be equal to constant" x3, "anyOf").
describe('hive per-action argument errors', () => {
  it('names the action and the values it accepts for a refused workspace', () => {
    expect(() =>
      parseSessionsToolActionArguments({
        action: 'spawn',
        objective: 'Fix it',
        workspace: 'current',
      }),
    ).toThrow(
      new Error(
        'workspace: "current" is not accepted by spawn. Use one of: share-parent, local, new-worktree. Call help with topic "spawn" for every parameter.',
      ),
    )
  })

  it('names a missing required field and the action that requires it', () => {
    expect(() =>
      parseSessionsToolActionArguments({ action: 'steer', sessionId: 'session-a', text: 'Stop' }),
    ).toThrow(
      new Error(
        'expectedRunId: required by steer. Expected: string. Call help with topic "steer" for every parameter.',
      ),
    )
  })

  it('says what shape a nested value takes', () => {
    expect(() =>
      parseSessionsToolActionArguments({
        action: 'delegation_submit',
        delegationId: 'delegation-a',
        summary: 'Done',
        evidence: ['tests pass'],
      }),
    ).toThrow(
      /^evidence: \["tests pass"\] is not accepted by delegation_submit\. Expected: array of \{ kind: observed-command\|workspace-diff\|artifact\|source-reference\|asserted-note, summary: string, reference\?: string, provenance\?: object \}/,
    )
  })

  it.each([
    [[], 'array of string (1..8 items)'],
    [['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], 'array of string (1..8 items)'],
  ])('names the item count a list must have: %j', (sessionIds, expected) => {
    expect(() =>
      parseSessionsToolActionArguments({ action: 'wait', sessionIds, timeoutMs: 1000 }),
    ).toThrow(`is not accepted by wait. Expected: ${expected}.`)
  })

  it('says a title must not be blank, and how long it may be', () => {
    expect(() =>
      parseSessionsToolActionArguments({ action: 'spawn', objective: 'Do it', title: '   ' }),
    ).toThrow(
      /^title: " {3}" is not accepted by spawn\. Expected: non-blank string of at most \d+ characters\./,
    )
  })

  it('names the pattern a string must match and the numbers a list takes', () => {
    let message = ''
    try {
      parseSessionsToolActionArguments({
        action: 'schedule_create',
        name: 'Daily',
        prompt: 'Check',
        schedule: { kind: 'daily', at: '25:00' },
      })
    } catch (error) {
      message = error instanceof Error ? error.message : ''
    }
    expect(message).toContain('at: string matching /^([01]\\d|2[0-3]):[0-5]\\d$/')
    expect(message).toContain('weekdays?: array of 1|2|3|4|5|6|7')
  })

  it('writes one line per bad field and never the raw validator output', () => {
    let message = ''
    try {
      parseSessionsToolActionArguments({ action: 'spawn', workspace: 'share-source' })
    } catch (error) {
      message = error instanceof Error ? error.message : ''
    }
    expect(message.split('\n')).toEqual([
      'objective: required by spawn. Expected: non-empty string.',
      'workspace: "share-source" is not accepted by spawn. Use one of: share-parent, local, new-worktree. Call help with topic "spawn" for every parameter.',
    ])
    expect(message).not.toMatch(/anyOf|must be equal to constant/)
  })

  it('falls back to a readable message for a failure no property explains', () => {
    const variant = Type.Object(
      { action: Type.Literal('closed'), name: Type.String() },
      { additionalProperties: false },
    )
    const message = invalidHiveArgumentsMessage('closed', variant, {
      action: 'closed',
      name: 'a',
      extra: 1,
    })
    expect(message).toBe(
      'extra: not accepted by closed.\narguments: must not have additional properties. Call help with topic "closed" for every parameter.',
    )
  })
})

describe('hive per-action accepted values in the flat schema', () => {
  function workspaceDescription(schema: unknown) {
    return fromAny<{ properties: { workspace?: { description?: string } } }, unknown>(
      structuredClone(schema),
    ).properties.workspace?.description
  }

  /** The values each action accepts for `workspace`, read from its variant by Check. */
  function acceptedWorkspaceValues(variants: typeof sessionsToolParameterVariants) {
    const candidates = [
      'current',
      'local',
      'new-worktree',
      'existing',
      'share-source',
      'share-parent',
    ]
    const accepted = new Map<string, string>()
    for (const variant of variants) {
      const schema = variant.properties.workspace
      const action = variantActionName(variant)
      if (!schema || !action) continue
      accepted.set(
        action,
        candidates
          .filter((value) => Check(schema, value))
          .sort()
          .join('|'),
      )
    }
    return accepted
  }

  /**
   * The note as action -> sorted values: "s|t for all; plus a, b: x|y; c: z." (unlisted actions
   * take the shared values only).
   */
  function parsePerActionNote(description: string, actions: readonly string[]) {
    const note = /(?:^| )(\S+) for all; plus (.+?)\.(?: |$)/.exec(description) ?? []
    const shared = note[1]?.split('|') ?? []
    const parsed = new Map(actions.map((action) => [action, [...shared]]))
    for (const group of (note[2] ?? '').split('; ')) {
      const [names = '', values = ''] = group.split(': ')
      for (const action of names.split(', ')) {
        parsed.set(action, [...(parsed.get(action) ?? []), ...values.split('|')])
      }
    }
    return new Map([...parsed].map(([action, values]) => [action, values.sort().join('|')]))
  }

  it('lists each action’s workspace values, in sync with the variants', () => {
    const description = workspaceDescription(
      flattenSessionsToolParameters(sessionsToolParameterVariants),
    )
    const accepted = acceptedWorkspaceValues(sessionsToolParameterVariants)
    expect(description).toMatch(/^local\|new-worktree for all; plus .*spawn: share-parent[;.]/)
    expect(parsePerActionNote(description ?? '', [...accepted.keys()])).toEqual(accepted)
  })

  it('lists them in the provider schema too, for the permitted actions only', () => {
    const description = workspaceDescription(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:create', 'sessions:start', 'sessions:spawn'],
        modelMultiAgentEnabled: true,
      }),
    )
    expect(parsePerActionNote(description ?? '', ['create', 'launch', 'spawn'])).toEqual(
      new Map([
        ['create', 'current|existing|local|new-worktree'],
        ['launch', 'current|existing|local|new-worktree'],
        ['spawn', 'local|new-worktree|share-parent'],
      ]),
    )
  })

  it('adds no note when the actions share no value, since the error names each one’s', () => {
    const variant = (action: string, values: readonly string[]) =>
      Type.Object({
        action: Type.Literal(action),
        mode: Type.Optional(Type.Union(values.map((value) => Type.Literal(value)))),
      })
    const shape = fromAny<{ properties: { mode?: { description?: string } } }, unknown>(
      structuredClone(
        flattenSessionsToolParameters([
          variant('first', ['a', 'b']),
          variant('second', ['c']),
          variant('third', ['a', 'b']),
        ]),
      ),
    )
    expect(shape.properties.mode?.description).toBeUndefined()
  })

  it('adds no note when every permitted action accepts the same values', () => {
    const description = workspaceDescription(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:spawn'],
        modelMultiAgentEnabled: true,
      }),
    )
    expect(description ?? '').not.toMatch(/for all/)
  })
})
