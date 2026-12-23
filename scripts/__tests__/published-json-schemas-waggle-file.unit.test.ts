import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writePiWaggleSettingsFileData } from '../../packages/pi-waggle/src/preset-storage'
import {
  patternOf,
  publishedPropertyNames,
  publishedSchemaErrors,
  readWaggleFileAtRuntime,
  record,
  removeScratchDirectories,
  scratchDirectory,
} from './published-json-schemas.test-harness'

const WAGGLE = 'website/public/schemas/waggle-presets.schema.json'
const WAGGLE_FILE = 'website/public/schemas/waggle.schema.json'

afterEach(removeScratchDirectories)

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

const lineup = {
  id: 'sweep',
  name: 'Sweep',
  models: [
    { model: 'anthropic/claude-sonnet-4-5', thinkingLevel: 'high', attempts: 2 },
    { model: 'openai/gpt-5.4', thinkingLevel: 'low', attempts: 1 },
  ],
  createdAt: 0,
  updatedAt: 0,
}
const defaults = {
  workspace: 'shared-folder',
  autoFuse: true,
  fusionModel: 'anthropic/claude-sonnet-4-5',
  fusionThinkingLevel: 'high',
}

describe('the waggle.json schema agrees with the runtime readers', () => {
  it.each([
    ['an empty file', {}],
    ['a $schema key', { $schema: 'https://openwaggle.ai/schemas/waggle.schema.json' }],
    [
      'one preset and a hidden built-in',
      { sequential: { presets: [preset], hiddenBuiltInPresetIds: ['debate'] } },
    ],
    [
      'a Lineup, defaults and a default Lineup',
      { parallel: { lineups: [lineup], defaults, defaultLineup: 'sweep' } },
    ],
    [
      'removal records',
      {
        sequential: { removed: [{ id: 'a', fingerprint: 5 }] },
        parallel: { removedLineups: [{ id: 'b', fingerprint: 6 }] },
      },
    ],
    [
      'keys it does not name, at the top level and in both sections',
      {
        $comment: 'mine',
        sequential: { presets: [], note: 1 },
        parallel: { lineups: [], futureSetting: { a: true } },
      },
    ],
    ['both sections', { sequential: { presets: [preset] }, parallel: { lineups: [lineup] } }],
  ])('accepts %s', async (_name, file) => {
    expect(await publishedSchemaErrors(WAGGLE_FILE, file)).toEqual([])
    const read = await readWaggleFileAtRuntime(file)
    expect(read.skippedPresets).toBe(0)
    expect(read.skippedLineups).toBe(0)
    expect(read.defaultsAccepted).toBe(true)
  })

  it.each([
    ['a bare id', { sequential: { removed: ['a'] } }],
    ['a record with no fingerprint', { parallel: { removedLineups: [{ id: 'b' }] } }],
    ['a record with no id', { sequential: { removed: [{ fingerprint: 1 }] } }],
  ])('rejects a removal list holding %s', async (_name, file) => {
    expect(await publishedSchemaErrors(WAGGLE_FILE, file)).not.toEqual([])
  })

  it('skips a preset the schema rejects', async () => {
    const file = { sequential: { presets: [{ ...preset, id: '' }] } }
    expect(await publishedSchemaErrors(WAGGLE_FILE, file)).not.toEqual([])
    expect((await readWaggleFileAtRuntime(file)).skippedPresets).toBe(1)
  })

  it.each([
    ['a Lineup with no models', { ...lineup, models: [] }],
    [
      'a Lineup with 5 attempts on one model',
      { ...lineup, models: [{ ...lineup.models[0], attempts: 5 }] },
    ],
    [
      'a Lineup with an unknown thinking level',
      { ...lineup, models: [{ ...lineup.models[0], thinkingLevel: 'ludicrous' }] },
    ],
    ['a blank Lineup id', { ...lineup, id: '' }],
    ['a negative timestamp', { ...lineup, createdAt: -1 }],
  ])('skips %s', async (_name, invalid) => {
    const file = { parallel: { lineups: [invalid] } }
    expect(await publishedSchemaErrors(WAGGLE_FILE, file)).not.toEqual([])
    expect((await readWaggleFileAtRuntime(file)).skippedLineups).toBe(1)
  })

  it('leaves the rule that automatic Fusion needs a Fusion model to the runtime', async () => {
    // JSON Schema cannot say it, so the schema accepts what the reader then ignores.
    const file = { parallel: { defaults: { ...defaults, fusionModel: null } } }
    expect((await readWaggleFileAtRuntime(file)).defaultsAccepted).toBe(false)
    expect(await publishedSchemaErrors(WAGGLE_FILE, file)).toEqual([])
  })

  it('has the Sequential preset model pattern of the legacy file', async () => {
    const pointer = [
      'properties',
      'config',
      'properties',
      'agents',
      'prefixItems',
      '0',
      'properties',
      'model',
    ]
    const legacy = await patternOf(WAGGLE, ['properties', 'wagglePresets', 'items', ...pointer])
    const current = await patternOf(WAGGLE_FILE, [
      'properties',
      'sequential',
      'properties',
      'presets',
      'items',
      ...pointer,
    ])
    expect(current.source).toBe(legacy.source)
  })

  it('describes the sections pi-waggle and OpenWaggle write, and a $schema key', async () => {
    const filePath = path.join(scratchDirectory('ow-waggle-file-keys-'), 'waggle.json')
    await writePiWaggleSettingsFileData(filePath, { wagglePresets: [], hiddenBuiltInPresetIds: [] })
    const written = Object.keys(record(JSON.parse(await readFile(filePath, 'utf8'))))
    const properties = await publishedPropertyNames(WAGGLE_FILE)
    for (const key of [...written, 'parallel']) expect(properties).toContain(key)
    expect(properties).toContain('$schema')
  })
})
