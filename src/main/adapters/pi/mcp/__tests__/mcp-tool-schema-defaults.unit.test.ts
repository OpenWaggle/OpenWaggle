import { type ToolCall, validateToolArguments } from '@earendil-works/pi-ai'
import { describe, expect, it } from 'vitest'
import { isJsonSchemaObject } from '../../json-schema-object'
import { withDefaultedPropertiesOptional } from '../mcp-tool-schema-defaults'
import { repairMcpToolListResult } from '../mcp-tool-schema-repair'

/** Playwright MCP's `browser_take_screenshot` input schema, as it lists it (#586). */
const SCREENSHOT_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['png', 'jpeg'], default: 'png' },
    filename: { type: 'string' },
    scale: { default: 'css', type: 'string', enum: ['css', 'device'] },
    element: { type: 'string' },
  },
  required: ['type', 'scale', 'element'],
  additionalProperties: false,
}

/** Validates `args` as Pi does before it runs a tool: against the schema, without defaults. */
function validate(parameters: unknown, args: ToolCall['arguments']) {
  if (!isJsonSchemaObject(parameters)) throw new Error('The schema is not an object.')
  const tool = { name: 'browser_take_screenshot', description: 'screenshot', parameters }
  return () =>
    validateToolArguments(tool, {
      type: 'toolCall',
      id: 'call-1',
      name: tool.name,
      arguments: args,
    })
}

describe('withDefaultedPropertiesOptional', () => {
  it('drops a top-level property with a default from required and keeps one without', () => {
    const { schema, repairs } = withDefaultedPropertiesOptional(SCREENSHOT_SCHEMA)

    expect(schema).toEqual({ ...SCREENSHOT_SCHEMA, required: ['element'] })
    expect(repairs).toEqual([
      'made #/properties/type optional: it has a default',
      'made #/properties/scale optional: it has a default',
    ])
  })

  it('lets Pi accept a call that leaves the defaulted property out, without inserting it', () => {
    const args = { filename: 'page.png', element: 'body' }

    expect(validate(SCREENSHOT_SCHEMA, args)).toThrow(/scale/)
    expect(validate(withDefaultedPropertiesOptional(SCREENSHOT_SCHEMA).schema, args)()).toEqual(
      args,
    )
    expect(validate(withDefaultedPropertiesOptional(SCREENSHOT_SCHEMA).schema, {})).toThrow(
      /element/,
    )
  })

  it('leaves required out rather than empty when every required property has a default', () => {
    const { schema } = withDefaultedPropertiesOptional({
      type: 'object',
      properties: { level: { type: 'string', default: 'info' } },
      required: ['level'],
    })

    expect(schema).toEqual({
      type: 'object',
      properties: { level: { type: 'string', default: 'info' } },
    })
  })

  it('repairs nested properties, items, composition members and $defs', () => {
    const input = {
      type: 'object',
      properties: {
        options: {
          type: 'object',
          properties: { static: { type: 'boolean', default: false }, url: { type: 'string' } },
          required: ['static', 'url'],
        },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: { wait: { type: 'number', default: 0 } },
            required: ['wait'],
          },
        },
      },
      anyOf: [{ properties: { mode: { default: 'fast' } }, required: ['mode'] }],
      allOf: [{ properties: { id: { type: 'string' } }, required: ['id'] }],
      $defs: {
        Target: { properties: { frame: { default: 'main' } }, required: ['frame'] },
      },
    }

    const { schema } = withDefaultedPropertiesOptional(input)

    expect(schema).toEqual({
      ...input,
      properties: {
        options: { ...input.properties.options, required: ['url'] },
        steps: {
          type: 'array',
          items: { type: 'object', properties: { wait: { type: 'number', default: 0 } } },
        },
      },
      anyOf: [{ properties: { mode: { default: 'fast' } } }],
      $defs: { Target: { properties: { frame: { default: 'main' } } } },
    })
  })

  it('keeps a property whose default lives only behind a $ref required', () => {
    const input = {
      type: 'object',
      properties: { scale: { $ref: '#/$defs/Scale' } },
      required: ['scale'],
      $defs: { Scale: { type: 'string', default: 'css' } },
    }

    const result = withDefaultedPropertiesOptional(input)

    expect(result.schema).toBe(input)
    expect(result.repairs).toEqual([])
  })

  it('does not mutate the schema it repairs', () => {
    const input = structuredClone({
      ...SCREENSHOT_SCHEMA,
      properties: {
        ...SCREENSHOT_SCHEMA.properties,
        nested: { type: 'object', properties: { a: { default: 1 } }, required: ['a'] },
      },
    })
    const before = structuredClone(input)

    const { schema } = withDefaultedPropertiesOptional(input)

    expect(input).toEqual(before)
    expect(schema).not.toBe(input)
  })
})

describe('repairMcpToolListResult with defaulted required properties', () => {
  it('makes them optional for every server and leaves the listed tool untouched', () => {
    const tool = { name: 'browser_take_screenshot', inputSchema: SCREENSHOT_SCHEMA }
    const listed = structuredClone(tool)

    const result = repairMcpToolListResult('playwright', 'tools/list', { tools: [tool] })

    expect(result).toEqual({
      tools: [{ ...tool, inputSchema: { ...SCREENSHOT_SCHEMA, required: ['element'] } }],
    })
    expect(tool).toEqual(listed)
  })

  it('applies before the provider repair flattens a root anyOf', () => {
    const result = repairMcpToolListResult('docs', 'tools/list', {
      tools: [
        {
          name: 'find',
          inputSchema: {
            anyOf: [
              { type: 'object', properties: { limit: { default: 10 } }, required: ['limit'] },
              { type: 'object', properties: { limit: { default: 10 } }, required: ['limit'] },
            ],
          },
        },
      ],
    })

    expect(result).toMatchObject({ tools: [{ inputSchema: { type: 'object' } }] })
    expect(JSON.stringify(result)).not.toContain('required')
  })
})
