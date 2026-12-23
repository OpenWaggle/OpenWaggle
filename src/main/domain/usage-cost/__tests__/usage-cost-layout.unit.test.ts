import type { UsageCostLayoutQuery } from '@shared/types/usage-cost'
import { describe, expect, it } from 'vitest'
import {
  summarizeUsageRecords,
  type UsageCostRecord,
  type UsageCostScanSession,
} from '../usage-cost-aggregate'
import { aggregateUsageCostLayout, type UsageCostKnownSession } from '../usage-cost-layout'

const NOW = new Date('2026-10-14T12:00:00')
const ALPHA = '/Users/dev/Projects/alpha'
const BETA = '/Users/dev/Projects/beta'

function record(day: number, cost: number, modelId = 'claude-opus-5-5') {
  return {
    timestampMs: new Date(2026, 9, day, 10).getTime(),
    provider: 'anthropic',
    modelId,
    tokens: { input: 10, output: 10, cacheRead: 80, cacheWrite: 0 },
    totalTokens: 100,
    recordedCostUsd: cost,
    estimatedCostUsd: null,
  } satisfies UsageCostRecord
}

function session(
  file: string,
  cwd: string,
  project: string | null,
  records: readonly UsageCostRecord[],
) {
  const scanned: UsageCostScanSession = {
    file,
    sessionId: `pi-${file}`,
    title: `Pi title ${file}`,
    cwd,
    resolvedProjectPath: project,
    origin: 'openwaggle',
    startedAtMs: null,
    lastActivityMs: null,
    buckets: summarizeUsageRecords(records),
  }
  return scanned
}

const SESSIONS = [
  session('/queen.jsonl', ALPHA, ALPHA, [record(13, 5), record(14, 1)]),
  session('/worker-1.jsonl', '/Users/dev/.openwaggle/worktrees/alpha/w1', ALPHA, [record(14, 3)]),
  session('/worker-2.jsonl', '/Users/dev/.openwaggle/worktrees/alpha/w2', ALPHA, [
    record(14, 2, 'claude-sonnet-5'),
  ]),
  session('/beta.jsonl', `${BETA}/packages/app`, BETA, [record(1, 50), record(12, 4)]),
]

const KNOWN: readonly UsageCostKnownSession[] = [
  {
    piSessionFile: '/queen.jsonl',
    sessionId: 'queen',
    title: 'Ship it',
    hiveRootSessionId: null,
    worktreeBranch: null,
  },
  {
    piSessionFile: '/worker-1.jsonl',
    sessionId: 'w1',
    title: 'Worker one',
    hiveRootSessionId: 'queen',
    worktreeBranch: 'ow/w1',
  },
  {
    piSessionFile: '/worker-2.jsonl',
    sessionId: 'w2',
    title: null,
    hiveRootSessionId: 'queen',
    worktreeBranch: 'ow/w2',
  },
]

function layout(
  layoutName: UsageCostLayoutQuery['layout'],
  preset: UsageCostLayoutQuery['preset'] = '7d',
) {
  return aggregateUsageCostLayout(
    {
      sessions: SESSIONS,
      stats: { scannedFiles: 4, scannedFilesCached: 0, scanDurationMs: 1 },
      display: {
        homePath: '/Users/dev',
        temporaryRoots: ['/tmp'],
        displayNames: { [ALPHA]: 'Alpha' },
      },
      knownSessions: KNOWN,
    },
    { preset, origin: 'all', layout: layoutName },
    NOW,
  )
}

function projects(preset: UsageCostLayoutQuery['preset'] = '7d') {
  const result = layout('projects', preset)
  if (result.layout !== 'projects') throw new Error('Expected the Projects layout')
  return result
}

function models() {
  const result = layout('models')
  if (result.layout !== 'models') throw new Error('Expected the Models layout')
  return result
}

function hives() {
  const result = layout('hives')
  if (result.layout !== 'hives') throw new Error('Expected the Hives & sessions layout')
  return result
}

describe('the Projects layout', () => {
  it('gives every day of the range and each project its days, sessions and worktrees', () => {
    const result = projects()
    expect(result.days).toEqual([
      '2026-10-08',
      '2026-10-09',
      '2026-10-10',
      '2026-10-11',
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
    ])
    const [alpha, beta] = result.projects
    expect(alpha).toMatchObject({
      projectPath: ALPHA,
      projectLabel: 'Alpha',
      detail: '~/Projects/alpha',
      recordedCostUsd: 11,
      sessionCount: 3,
      worktreeCount: 2,
    })
    expect(alpha?.days.map((day) => [day.day, day.recordedCostUsd])).toEqual([
      ['2026-10-13', 5],
      ['2026-10-14', 6],
    ])
    // A subfolder of the project is not a worktree; usage before the range is left out.
    expect(beta).toMatchObject({ projectPath: BETA, recordedCostUsd: 4, worktreeCount: 0 })
  })

  it('starts All time on the first day with usage', () => {
    const result = projects('all')
    expect(result.days[0]).toBe('2026-10-01')
    expect(result.days.at(-1)).toBe('2026-10-14')
    expect(result.projects[0]?.projectPath).toBe(BETA)
  })
})

describe('the Models layout', () => {
  it('splits each model by project, most spend first', () => {
    const [opus, sonnet] = models().models
    expect(opus).toMatchObject({
      key: 'anthropic/claude-opus-5-5',
      name: 'claude-opus-5-5',
      variants: [{ provider: 'anthropic', modelId: 'claude-opus-5-5' }],
      recordedCostUsd: 13,
    })
    expect(
      opus?.projects.map((project) => [project.projectLabel, project.recordedCostUsd]),
    ).toEqual([
      ['Alpha', 9],
      ['beta', 4],
    ])
    expect(sonnet).toMatchObject({ name: 'claude-sonnet-5', recordedCostUsd: 2 })
  })

  it('lists the models Pi gives one name as one row, with every provider and id it adds up', () => {
    const bedrock = { ...record(14, 7), provider: 'amazon-bedrock', modelId: 'eu.claude-opus-5-5' }
    const result = aggregateUsageCostLayout(
      {
        sessions: [...SESSIONS, session('/eu.jsonl', ALPHA, ALPHA, [bedrock])],
        stats: { scannedFiles: 5, scannedFilesCached: 0, scanDurationMs: 1 },
        display: { homePath: '/Users/dev', temporaryRoots: [], displayNames: {} },
        modelNames: {
          'anthropic/claude-opus-5-5': 'Claude Opus 5.5',
          'amazon-bedrock/eu.claude-opus-5-5': 'Claude Opus 5.5',
        },
      },
      { preset: '7d', origin: 'all', layout: 'models' },
      NOW,
    )
    if (result.layout !== 'models') throw new Error('Expected the Models layout')
    expect(result.models.map((model) => model.name)).toEqual(['Claude Opus 5.5', 'claude-sonnet-5'])
    expect(result.models[0]).toMatchObject({
      key: 'name:Claude Opus 5.5',
      recordedCostUsd: 20,
      variants: [
        { provider: 'anthropic', modelId: 'claude-opus-5-5' },
        { provider: 'amazon-bedrock', modelId: 'eu.claude-opus-5-5' },
      ],
    })
  })
})

describe('the Hives & sessions layout', () => {
  it('counts a Queen and its Workers together', () => {
    const result = hives()
    expect(result.hives).toEqual([
      expect.objectContaining({
        rootSessionId: 'queen',
        title: 'Ship it',
        projectLabel: 'Alpha',
        workerCount: 2,
        recordedCostUsd: 11,
      }),
    ])
  })

  it('names sessions by OpenWaggle title and branch, else by Pi', () => {
    const rows = hives().sessions
    expect(rows.map((row) => [row.sessionId, row.title, row.worktreeBranch])).toEqual([
      ['queen', 'Ship it', null],
      ['pi-/beta.jsonl', 'Pi title /beta.jsonl', null],
      ['w1', 'Worker one', 'ow/w1'],
      ['w2', 'Pi title /worker-2.jsonl', 'ow/w2'],
    ])
  })
})
