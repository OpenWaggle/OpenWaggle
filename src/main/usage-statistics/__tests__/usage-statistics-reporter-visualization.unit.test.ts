import { USAGE_STATISTICS_CATALOG_PROVIDER_MODELS } from '@shared/usage-statistics/catalog.generated'
import {
  USAGE_STATISTICS_FEATURE_FLAGS,
  USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS,
  USAGE_STATISTICS_VISUALIZATION_ERROR_CATEGORIES,
  USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES,
  USAGE_STATISTICS_VISUALIZATION_FAILURE_KINDS,
  USAGE_STATISTICS_VISUALIZATION_LIBRARIES,
  USAGE_STATISTICS_VISUALIZATION_PACKAGES,
  USAGE_STATISTICS_VISUALIZATION_PHASES,
} from '@shared/usage-statistics/contract'
import { describe, expect, it, vi } from 'vitest'
import { piBuiltinCatalogIdentity } from '../../adapters/pi/pi-usage-statistics'
import {
  EMPTY_USAGE_STATISTICS_DAY,
  type UsageStatisticsDay,
} from '../../domain/usage-statistics/usage-statistics-observations'
import {
  day,
  expectValidRequests,
  harness,
  hostState,
  REPORTED,
  report,
} from './usage-statistics-reporter.test-harness'

vi.mock('../../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

describe('Usage statistics reporter visualization events (ADR 0111)', () => {
  it('sends visualization.shown and drops the latest ones first when a day would not fit a request', async () => {
    const LONG_PROVIDER = `provider-${'p'.repeat(119)}`
    const LONG_MODEL = `model-${'m'.repeat(122)}`
    const LONG_VERSION = `1.0.0-${'v'.repeat(58)}`
    const RUN = {
      entry_point: 'app',
      provider: LONG_PROVIDER,
      model: LONG_MODEL,
      thinking_level: 'minimal',
      access_mode: 'ask-for-approval',
      waggle: false,
      result: 'failed',
      failure_code: 'provider-unavailable',
      duration_s: 604_800,
      input_tokens: 1_000_000_000_000,
      output_tokens: 1_000_000_000_000,
    } as const
    const LONGEST_PACKAGES = [...USAGE_STATISTICS_VISUALIZATION_PACKAGES]
      .sort((a, b) => b.length - a.length)
      .slice(0, 32)
    const VISUALIZATION = {
      outcome: 'errors',
      failure_kinds: [...USAGE_STATISTICS_VISUALIZATION_FAILURE_KINDS],
      phases: [...USAGE_STATISTICS_VISUALIZATION_PHASES],
      error_types: [...USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES],
      error_categories: [...USAGE_STATISTICS_VISUALIZATION_ERROR_CATEGORIES],
      libraries: [...USAGE_STATISTICS_VISUALIZATION_LIBRARIES],
      cdn_hosts: [...USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS],
      packages: LONGEST_PACKAGES,
      provider: LONG_PROVIDER,
      model: LONG_MODEL,
      skill_version: '1',
    } as const
    const observed: UsageStatisticsDay = {
      ...EMPTY_USAGE_STATISTICS_DAY,
      ranRun: true,
      entryPoints: ['app'],
      features: [...USAGE_STATISTICS_FEATURE_FLAGS],
      mcpServers: Array.from(
        { length: 32 },
        (_, index) => `mcp-${String(index).padStart(2, '0')}-${'s'.repeat(121)}`,
      ),
      skills: Array.from(
        { length: 32 },
        (_, index) => `skill-${String(index).padStart(2, '0')}-${'k'.repeat(119)}`,
      ),
      appOpened: 20,
      updates: Array.from({ length: 5 }, () => LONG_VERSION),
      events: Array.from({ length: 150 }, () => ({
        name: 'run.finished' as const,
        properties: RUN,
      })),
      visualizations: Array.from({ length: 100 }, () => VISUALIZATION),
    }
    const { requests, dependencies } = harness({
      state: hostState({ install: REPORTED, days: { '2026-10-02': observed } }),
    })

    expect(await report(dependencies)).toEqual({ status: 'done', sentDays: 1 })

    const [request] = requests
    const sent = request?.events.map((event) => event.name) ?? []
    expect(sent.filter((name) => name === 'run.finished')).toHaveLength(150)
    expect(sent.filter((name) => name === 'visualization.shown').length).toBeGreaterThan(0)
    expect(sent.filter((name) => name === 'visualization.shown').length).toBeLessThan(100)
    expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThanOrEqual(262_144)
    expectValidRequests(requests)
  })

  it('scrubs custom visualization provider and model names against Pi built-in catalog before sending', async () => {
    const builtinModel = USAGE_STATISTICS_CATALOG_PROVIDER_MODELS.anthropic?.[0]
    if (!builtinModel) throw new Error('Expected at least one built-in Anthropic model.')
    const observed = day([
      {
        kind: 'visualization-shown',
        properties: {
          outcome: 'ok',
          provider: 'acme-private-ollama',
          model: 'acme-secret-finetune',
          skill_version: '1',
        },
      },
      {
        kind: 'visualization-shown',
        properties: {
          outcome: 'ok',
          provider: 'anthropic',
          model: 'my-private-finetune',
          skill_version: '1',
        },
      },
      {
        kind: 'visualization-shown',
        properties: {
          outcome: 'ok',
          provider: 'anthropic',
          model: builtinModel,
          skill_version: '1',
        },
      },
      {
        kind: 'visualization-shown',
        properties: {
          outcome: 'ok',
          provider: 'acme-only-provider',
          skill_version: '1',
        },
      },
      {
        kind: 'visualization-shown',
        properties: {
          outcome: 'ok',
          model: 'acme-only-model',
          skill_version: '1',
        },
      },
    ])
    const { requests, dependencies } = harness({
      state: hostState({ install: REPORTED, days: { '2026-10-02': observed } }),
      resolveCatalogIdentity: piBuiltinCatalogIdentity,
    })

    expect(await report(dependencies)).toEqual({ status: 'done', sentDays: 1 })

    const visualizations = requests[0]?.events.filter(
      (event) => event.name === 'visualization.shown',
    )
    expect(
      visualizations?.map((event) => ({
        provider: event.properties.provider,
        model: event.properties.model,
      })),
    ).toEqual([
      { provider: 'custom', model: 'custom' },
      { provider: 'anthropic', model: 'custom' },
      { provider: 'anthropic', model: builtinModel },
      { provider: 'custom', model: undefined },
      { provider: undefined, model: 'custom' },
    ])
    expect(JSON.stringify(requests)).not.toContain('acme-private-ollama')
    expect(JSON.stringify(requests)).not.toContain('acme-secret-finetune')
    expect(JSON.stringify(requests)).not.toContain('my-private-finetune')
    expect(JSON.stringify(requests)).not.toContain('acme-only-provider')
    expect(JSON.stringify(requests)).not.toContain('acme-only-model')
    expectValidRequests(requests)
  })
})
