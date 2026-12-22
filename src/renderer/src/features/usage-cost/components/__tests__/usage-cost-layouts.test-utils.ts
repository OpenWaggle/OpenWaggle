import type {
  UsageCostBucket,
  UsageCostLayoutQuery,
  UsageCostLayoutResult,
} from '@shared/types/usage-cost'
import { useUsageCostPageStore } from '../../state/usage-cost-page-store'
import {
  DEFAULT_USAGE_COST_PREFERENCES,
  useUsageCostPreferencesStore,
} from '../../state/usage-cost-preferences-store'

const ALPHA = '/Users/dev/Projects/alpha'
const BETA = '/Users/dev/Projects/beta'

/** A bucket of `cost` recorded dollars over `total` tokens, all input unless `tokens` says more. */
function bucket(cost: number, total: number, tokens: Partial<UsageCostBucket['tokens']> = {}) {
  const result: UsageCostBucket = {
    tokens: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, ...tokens },
    recordedCostUsd: cost,
    estimatedCostUsd: 0,
    unpricedTokens: 0,
  }
  return result
}

const COMMON = {
  generatedAtMs: Date.parse('2026-12-22T12:00:00Z'),
  rangeStartMs: Date.parse('2026-12-20T00:00:00Z'),
  rangeEndMs: Date.parse('2026-12-22T12:00:00Z'),
  scannedFiles: 5,
  scannedFilesCached: 3,
  scanDurationMs: 42,
}

/**
 * Alpha spent $4.00 over 1.5k tokens ($1.00 on Dec 20, $3.00 on Dec 22), 100 of them unpriced;
 * Beta spent $2.00 on Dec 21.
 */
export function projectsLayout(query: UsageCostLayoutQuery) {
  const result: UsageCostLayoutResult = {
    ...COMMON,
    query,
    layout: 'projects',
    days: ['2026-12-20', '2026-12-21', '2026-12-22'],
    projects: [
      {
        ...bucket(4, 1000),
        unpricedTokens: 100,
        projectPath: ALPHA,
        projectLabel: 'Alpha',
        detail: '~/Projects/alpha',
        sessionCount: 3,
        worktreeCount: 2,
        days: [
          { ...bucket(1, 250), day: '2026-12-20' },
          { ...bucket(3, 750), unpricedTokens: 100, day: '2026-12-22' },
        ],
      },
      {
        ...bucket(2, 500),
        projectPath: BETA,
        projectLabel: 'Beta',
        detail: '~/Projects/beta',
        sessionCount: 1,
        worktreeCount: 0,
        days: [{ ...bucket(2, 500), day: '2026-12-21' }],
      },
    ],
  }
  return result
}

/** claude-opus-5-5 ran in both projects (Alpha at a 75% cache hit rate), gpt-5 only in Alpha. */
export function modelsLayout(query: UsageCostLayoutQuery) {
  const opusAlpha = bucket(3, 800, { input: 100, cacheRead: 600, cacheWrite: 100 })
  const result: UsageCostLayoutResult = {
    ...COMMON,
    query,
    layout: 'models',
    models: [
      {
        ...bucket(5, 1300, { input: 600, cacheRead: 600, cacheWrite: 100 }),
        key: 'name:Claude Opus 5.5',
        name: 'Claude Opus 5.5',
        variants: [
          { provider: 'anthropic', modelId: 'claude-opus-5-5' },
          { provider: 'amazon-bedrock', modelId: 'eu.anthropic.claude-opus-5-5' },
        ],
        projects: [
          { ...opusAlpha, projectPath: ALPHA, projectLabel: 'Alpha' },
          { ...bucket(2, 500), projectPath: BETA, projectLabel: 'Beta' },
        ],
      },
      {
        ...bucket(1, 200),
        key: 'openai/gpt-5',
        name: 'gpt-5',
        variants: [{ provider: 'openai', modelId: 'gpt-5' }],
        projects: [{ ...bucket(1, 200), projectPath: ALPHA, projectLabel: 'Alpha' }],
      },
    ],
  }
  return result
}

export function hivesLayout(query: UsageCostLayoutQuery) {
  const session = { origin: 'openwaggle', lastActivityMs: COMMON.generatedAtMs } as const
  const result: UsageCostLayoutResult = {
    ...COMMON,
    query,
    layout: 'hives',
    hives: [
      {
        ...bucket(3, 600),
        projectPath: ALPHA,
        projectLabel: 'Alpha',
        rootSessionId: 'queen-a',
        title: 'Ship the layouts',
        workerCount: 2,
      },
      {
        ...bucket(1, 200),
        projectPath: BETA,
        projectLabel: 'Beta',
        rootSessionId: 'queen-b',
        title: 'Beta migration',
        workerCount: 1,
      },
    ],
    sessions: [
      {
        ...bucket(2, 400),
        ...session,
        projectPath: ALPHA,
        projectLabel: 'Alpha',
        sessionId: 's-1',
        title: 'Fix the flaky checkout test',
        file: '/s/1.jsonl',
        worktreeBranch: 'ow/fix-flaky',
      },
      {
        ...bucket(1, 100),
        ...session,
        projectPath: BETA,
        projectLabel: 'Beta',
        sessionId: 's-2',
        title: null,
        file: '/s/2.jsonl',
        worktreeBranch: null,
      },
    ],
  }
  return result
}

/** The Host's answer to each layout, as the fixtures above. */
export function layoutAnswer(query: UsageCostLayoutQuery) {
  if (query.layout === 'models') return Promise.resolve(modelsLayout(query))
  if (query.layout === 'hives') return Promise.resolve(hivesLayout(query))
  return Promise.resolve(projectsLayout(query))
}

/** Each test starts on a fresh visit with nothing remembered. */
export function resetUsageCostStores() {
  window.localStorage.clear()
  useUsageCostPreferencesStore.setState(DEFAULT_USAGE_COST_PREFERENCES)
  useUsageCostPageStore.getState().reset()
}
