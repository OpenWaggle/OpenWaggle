import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writePiWagglePresetsFileData } from '../../packages/pi-waggle/src/preset-storage'
import {
  isProviderQualifiedWaggleModel,
  isWaggleInheritedModel,
} from '../../packages/waggle-core/src/config'
import { addMcpServerEntry } from '../../src/main/adapters/mcp/config/mcp-config-writer'
import {
  mcpFileErrorsAtRuntime,
  patternOf,
  publishedPropertyNames,
  publishedSchemaErrors,
  readWagglePresetsFileAtRuntime,
  record,
  removeScratchDirectories,
  scratchDirectory,
} from './published-json-schemas.test-harness'

const MCP = 'website/public/schemas/mcp.schema.json'
const WAGGLE = 'website/public/schemas/waggle-presets.schema.json'
const JSON_INDENT_SPACES = 2

afterEach(removeScratchDirectories)

describe('the mcp.json schema agrees with the runtime merge', () => {
  const file = (servers: Record<string, unknown>) => ({ mcpServers: servers })

  it.each([
    [
      'a local server',
      { fs: { command: 'npx', args: ['-y', 'server'], env: { KEY: '${KEY}' }, cwd: '.' } },
    ],
    [
      'a remote server with a secret',
      { gh: { url: 'https://example.com/mcp', headers: { Authorization: { secret: 'gh-auth' } } } },
    ],
    ['an SSE server', { old: { type: 'sse', url: 'http://localhost:3000/sse' } }],
    ['a WebSocket server', { ws: { url: 'wss://example.com/mcp' } }],
    ['an explicit stdio type', { fs: { type: 'stdio', command: 'uvx' } }],
    [
      'exposures',
      { fs: { command: 'x', exposure: 'deferred', toolExposure: { 'delete_*': 'hidden' } } },
    ],
    ['the older exposure name', { fs: { command: 'x', exposure: 'codemode-deferred' } }],
    [
      'an OAuth client',
      {
        s: {
          url: 'https://x.dev/mcp',
          oauth: { clientId: 'id', callbackPort: 8765, scope: 'read' },
        },
      },
    ],
    [
      'an auto OAuth registration',
      { s: { url: 'https://x.dev/mcp', oauth: { clientRegistration: 'auto' } } },
    ],
    [
      'an override of a server an earlier file defines',
      { base: { enabled: false, exposure: 'hidden' } },
    ],
    ['a timeout', { fs: { command: 'x', timeout: 120, description: 'Files', enabled: true } }],
    ['the stateless MCP revision', { r: { url: 'https://x.dev/mcp', protocol: '2026-07-28' } }],
  ])('accepts %s', async (_name, servers) => {
    expect(await publishedSchemaErrors(MCP, file(servers))).toEqual([])
    expect(mcpFileErrorsAtRuntime(file(servers), ['base'])).toEqual([])
  })

  it.each([
    ['a server name with a space', { 'my docs': { command: 'x' } }],
    ['args that are not strings', { fs: { command: 'x', args: [1] } }],
    ['a zero timeout', { fs: { command: 'x', timeout: 0 } }],
    ['an MCP revision Pi does not speak', { fs: { command: 'x', protocol: '2025-11-25' } }],
    ['an unknown exposure', { fs: { command: 'x', exposure: 'visible' } }],
    ['a file URL', { r: { url: 'file:///tmp/mcp' } }],
    ['a ws URL for an SSE server', { r: { type: 'sse', url: 'ws://localhost/mcp' } }],
    ['an unknown transport type', { r: { type: 'grpc', url: 'https://x.dev' } }],
    [
      'a secret reference with an extra key',
      { r: { command: 'x', env: { K: { secret: 's', note: 1 } } } },
    ],
    ['an entry with neither command nor url', { r: { args: ['x'] } }],
    ['an override with a key overrides cannot set', { base: { enabled: false, description: 'x' } }],
    [
      'an OAuth port out of range',
      { s: { url: 'https://x.dev/mcp', oauth: { callbackPort: 70000 } } },
    ],
    [
      'an unknown OAuth registration',
      { s: { url: 'https://x.dev/mcp', oauth: { clientRegistration: 'manual' } } },
    ],
  ])('rejects %s', async (_name, servers) => {
    expect(await publishedSchemaErrors(MCP, file(servers))).not.toEqual([])
    expect(mcpFileErrorsAtRuntime(file(servers), ['base'])).not.toEqual([])
  })

  it('accepts a $schema key and keeps it when OpenWaggle adds a server', async () => {
    const schemaUrl = 'https://openwaggle.ai/schemas/mcp.schema.json'
    const value = { $schema: schemaUrl, mcpServers: {} }
    expect(mcpFileErrorsAtRuntime(value)).toEqual([])
    expect(await publishedSchemaErrors(MCP, value)).toEqual([])
    const filePath = path.join(scratchDirectory('ow-mcp-schema-key-'), 'mcp.json')
    await writeFile(filePath, `${JSON.stringify(value, null, JSON_INDENT_SPACES)}\n`)
    addMcpServerEntry(filePath, 'fs', { command: 'npx' })
    const written: unknown = JSON.parse(await readFile(filePath, 'utf8'))
    expect(written).toMatchObject({ $schema: schemaUrl, mcpServers: { fs: { command: 'npx' } } })
  })
})

const preset = {
  id: 'review',
  name: 'Review',
  description: 'Two reviewers.',
  config: {
    mode: 'sequential',
    agents: [
      { label: 'A', model: '$inherit', roleDescription: 'Propose.', color: 'blue' },
      { label: 'B', model: 'openai/gpt-5.4', roleDescription: 'Check.', color: 'amber' },
    ],
    stop: { stopEarlyOnAgreement: true, maxTurns: 8 },
  },
  isBuiltIn: false,
  createdAt: 0,
  updatedAt: 0,
}

describe('the Waggle presets schema agrees with the runtime reader', () => {
  it.each([
    ['an empty file', {}],
    [
      'one preset and a hidden built-in',
      { wagglePresets: [preset], hiddenBuiltInPresetIds: ['debate'] },
    ],
  ])('accepts %s', async (_name, file) => {
    expect(await publishedSchemaErrors(WAGGLE, file)).toEqual([])
    expect((await readWagglePresetsFileAtRuntime(file)).skipped).toBe(0)
  })

  it('still accepts a preset stored with the legacy stop condition', async () => {
    const legacy = {
      ...preset,
      config: { ...preset.config, stop: { primary: 'user-stop', maxTurnsSafety: 50 } },
    }
    const file = { wagglePresets: [legacy] }
    expect(await publishedSchemaErrors(WAGGLE, file)).toEqual([])
    expect((await readWagglePresetsFileAtRuntime(file)).skipped).toBe(0)
  })

  it.each([
    [
      'a model without a provider',
      {
        ...preset,
        config: {
          ...preset.config,
          agents: [preset.config.agents[0], { ...preset.config.agents[1], model: 'gpt-5.4' }],
        },
      },
    ],
    ['one agent', { ...preset, config: { ...preset.config, agents: [preset.config.agents[0]] } }],
    [
      'an unknown color',
      {
        ...preset,
        config: {
          ...preset.config,
          agents: [{ ...preset.config.agents[0], color: 'red' }, preset.config.agents[1]],
        },
      },
    ],
    [
      'a turn limit of 1',
      {
        ...preset,
        config: { ...preset.config, stop: { stopEarlyOnAgreement: true, maxTurns: 1 } },
      },
    ],
    [
      'a turn limit above 20',
      {
        ...preset,
        config: { ...preset.config, stop: { stopEarlyOnAgreement: true, maxTurns: 21 } },
      },
    ],
    [
      'a legacy turn limit of 0',
      {
        ...preset,
        config: { ...preset.config, stop: { primary: 'consensus', maxTurnsSafety: 0 } },
      },
    ],
    [
      'an unknown legacy stop condition',
      { ...preset, config: { ...preset.config, stop: { primary: 'timeout', maxTurnsSafety: 8 } } },
    ],
    ['a negative timestamp', { ...preset, createdAt: -1 }],
    ['an empty id', { ...preset, id: '' }],
  ])('skips a preset with %s', async (_name, invalid) => {
    const file = { wagglePresets: [invalid] }
    expect(await publishedSchemaErrors(WAGGLE, file)).not.toEqual([])
    expect((await readWagglePresetsFileAtRuntime(file)).skipped).toBe(1)
  })

  it('has the model pattern of the runtime model check', async () => {
    const model = await patternOf(WAGGLE, [
      'properties',
      'wagglePresets',
      'items',
      'properties',
      'config',
      'properties',
      'agents',
      'prefixItems',
      '0',
      'properties',
      'model',
    ])
    for (const candidate of [
      '$inherit',
      'openai/gpt-5.4',
      'openrouter/anthropic/claude',
      'a/b',
      'gpt-5.4',
      '/model',
      'provider/',
      ' openai/gpt',
      'openai/gpt ',
      'open ai/gpt 5',
      '$inherit ',
    ]) {
      expect(model.test(candidate), candidate).toBe(
        isWaggleInheritedModel(candidate) || isProviderQualifiedWaggleModel(candidate),
      )
    }
  })

  it('describes exactly the keys pi-waggle writes, without a $schema key', async () => {
    const filePath = path.join(scratchDirectory('ow-waggle-keys-'), 'waggle-presets.json')
    await writePiWagglePresetsFileData(filePath, { wagglePresets: [], hiddenBuiltInPresetIds: [] })
    const written = Object.keys(record(JSON.parse(await readFile(filePath, 'utf8'))))
    const properties = await publishedPropertyNames(WAGGLE)
    expect(written.sort()).toEqual(properties.sort())
  })
})
