import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'
import { afterEach, describe, expect, it } from 'vitest'
import { createPiCatalogCostEstimator, createPiUsageCostScanner } from '../pi-usage-cost-scanner'

const TOKENS = { input: 1_000_000, output: 100_000, cacheRead: 0, cacheWrite: 0 }

describe('createPiCatalogCostEstimator', () => {
  it("prices a record from Pi's built-in catalog when the record has no cost", () => {
    const model = getBuiltinModels('anthropic').find((entry) => entry.cost.input > 0)
    if (!model) throw new Error('Pi ships no priced Anthropic model')
    const estimate = createPiCatalogCostEstimator()('anthropic', model.id, TOKENS)
    expect(estimate).toBeCloseTo(model.cost.input + model.cost.output / 10, 6)
  })

  it('returns null for a model the catalog does not know', () => {
    expect(createPiCatalogCostEstimator()('anthropic', 'not-a-real-model', TOKENS)).toBeNull()
  })
})

describe('Pi model names in a scan', () => {
  let tempDir: string | null = null

  afterEach(async () => {
    if (tempDir !== null) await rm(tempDir, { recursive: true, force: true })
    tempDir = null
  })

  it("names a regional deployment by Pi's name without its region", async () => {
    const regional = getBuiltinModels('amazon-bedrock').find((entry) =>
      entry.name.endsWith(' (EU)'),
    )
    if (!regional) throw new Error('Pi ships no EU Bedrock model')
    tempDir = await mkdtemp(path.join(tmpdir(), 'usage-cost-names-'))
    await mkdir(path.join(tempDir, '--p--'), { recursive: true })
    const lines = [
      { type: 'session', id: 's', cwd: '/tmp/p', timestamp: '2026-10-14T08:00:00.000Z' },
      {
        type: 'message',
        id: 'a',
        parentId: null,
        timestamp: '2026-10-14T08:01:00.000Z',
        message: {
          role: 'assistant',
          provider: 'amazon-bedrock',
          model: regional.id,
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
        },
      },
    ]
    await writeFile(
      path.join(tempDir, '--p--', 'a.jsonl'),
      lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
      'utf8',
    )

    const { modelNames } = await createPiUsageCostScanner({
      sessionsRoot: tempDir,
    }).collectSessions({ rangeStartMs: null })
    expect(modelNames[`amazon-bedrock/${regional.id}`]).toBe(
      regional.name.slice(0, -' (EU)'.length),
    )
  })
})
