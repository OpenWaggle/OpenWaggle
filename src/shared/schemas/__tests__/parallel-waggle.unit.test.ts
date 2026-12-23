import { DEFAULT_PARALLEL_WAGGLE_DEFAULTS } from '@shared/constants/parallel-waggle'
import { decodeUnknownExactOrThrow } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import {
  lineupInputSchema,
  lineupSchema,
  parallelWaggleDefaultsSchema,
  parallelWaggleGroupEventSchema,
  parallelWaggleGroupSummarySchema,
} from '../parallel-waggle'
import { createParallelWaggleGroupCommandSchema } from '../parallel-waggle-commands'
import {
  accepts,
  createCommand,
  group,
  lineupModels,
  memberBase,
  MODEL,
  OTHER_MODEL,
} from './parallel-waggle.test-support'

describe('Lineup schemas', () => {
  it('accepts a Lineup and a Lineup to save with no id', () => {
    const lineup = {
      id: 'lineup-1',
      name: 'Reviewers',
      models: lineupModels(),
      createdAt: 1,
      updatedAt: 2,
    }
    expect(accepts(lineupSchema, lineup)).toBe(true)
    expect(accepts(lineupInputSchema, { name: 'Reviewers', models: lineupModels() })).toBe(true)
    expect(
      accepts(lineupInputSchema, { id: 'lineup-1', name: 'Reviewers', models: lineupModels() }),
    ).toBe(true)
  })

  it.each([
    ['no models', { models: [] }],
    ['zero Attempts', { models: [{ model: MODEL, thinkingLevel: 'high', attempts: 0 }] }],
    [
      'five Attempts of one model',
      { models: [{ model: MODEL, thinkingLevel: 'high', attempts: 5 }] },
    ],
    [
      'a fraction of an Attempt',
      { models: [{ model: MODEL, thinkingLevel: 'high', attempts: 1.5 }] },
    ],
    [
      'a model with no provider',
      { models: [{ model: 'gpt-5', thinkingLevel: 'high', attempts: 1 }] },
    ],
    [
      'an unknown thinking level',
      { models: [{ model: MODEL, thinkingLevel: 'extreme', attempts: 1 }] },
    ],
    ['a blank name', { name: '   ' }],
    ['a name over 80 characters', { name: 'x'.repeat(81) }],
    [
      'more than sixteen Attempts in all',
      {
        models: Array.from({ length: 5 }, (_, index) => ({
          model: `p/m${String(index)}`,
          thinkingLevel: 'low',
          attempts: 4,
        })),
      },
    ],
  ])('refuses a Lineup with %s', (_label, overrides) => {
    expect(
      accepts(lineupInputSchema, { name: 'Reviewers', models: lineupModels(), ...overrides }),
    ).toBe(false)
  })

  it('allows a Lineup of one Attempt, which a message may not send', () => {
    const models = [{ model: MODEL, thinkingLevel: 'high', attempts: 1 }]
    expect(accepts(lineupInputSchema, { name: 'Solo', models })).toBe(true)
    expect(accepts(createParallelWaggleGroupCommandSchema, createCommand({ models }))).toBe(false)
  })
})

describe('Parallel Waggle defaults', () => {
  it('starts as separate worktrees and a Fusion only on request', () => {
    expect(DEFAULT_PARALLEL_WAGGLE_DEFAULTS).toEqual({
      workspace: 'separate-worktrees',
      autoFuse: false,
      fusionModel: null,
      fusionThinkingLevel: 'medium',
    })
    expect(accepts(parallelWaggleDefaultsSchema, DEFAULT_PARALLEL_WAGGLE_DEFAULTS)).toBe(true)
  })

  it('needs a Fusion model for automatic Fusion', () => {
    const automatic = {
      ...DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
      workspace: 'shared-folder',
      autoFuse: true,
    }
    expect(accepts(parallelWaggleDefaultsSchema, automatic)).toBe(false)
    expect(accepts(parallelWaggleDefaultsSchema, { ...automatic, fusionModel: OTHER_MODEL })).toBe(
      true,
    )
  })

  it('refuses a workspace it does not know', () => {
    expect(
      accepts(parallelWaggleDefaultsSchema, {
        ...DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
        workspace: 'cloud',
      }),
    ).toBe(false)
  })
})

describe('Parallel Waggle group summary', () => {
  it('accepts a group with a Fusion and its Attempts', () => {
    const decoded = decodeUnknownExactOrThrow(parallelWaggleGroupSummarySchema, group())
    expect(decoded.members.map((member) => member.role)).toEqual(['fusion', 'attempt', 'attempt'])
  })

  it('accepts members that are not measurable yet', () => {
    const value = {
      ...group(),
      projectPath: null,
      baseRef: null,
      baseCommit: null,
      members: [
        {
          ...memberBase('attempt-1', 'attempt', 0),
          state: 'preparing',
          diff: null,
          startedAt: null,
          durationMs: null,
          costUsd: null,
          replyExcerpt: null,
        },
        { ...memberBase('attempt-2', 'attempt', 1), workspace: 'chat-folder', diff: null },
      ],
    }
    expect(accepts(parallelWaggleGroupSummarySchema, value)).toBe(true)
  })

  it.each([
    ['a status it does not know', { status: 'paused' }],
    ['a workspace it does not know', { workspace: 'cloud' }],
    [
      'a member with an unknown state',
      { members: [{ ...memberBase('attempt-1', 'attempt', 0), state: 'sleeping' }] },
    ],
    [
      'a member with an unknown role',
      { members: [{ ...memberBase('attempt-1', 'attempt', 0), role: 'judge' }] },
    ],
    ['a Fusion with no sources', { members: [memberBase('fusion-1', 'fusion', 0)] }],
    [
      'a negative diff',
      {
        members: [
          {
            ...memberBase('attempt-1', 'attempt', 0),
            diff: { additions: -1, deletions: 0, files: 0 },
          },
        ],
      },
    ],
    [
      'a reply excerpt past its bound',
      { members: [{ ...memberBase('attempt-1', 'attempt', 0), replyExcerpt: 'x'.repeat(401) }] },
    ],
  ])('refuses a group with %s', (_label, overrides) => {
    expect(accepts(parallelWaggleGroupSummarySchema, { ...group(), ...overrides })).toBe(false)
  })

  it('publishes a group change as its summary, or as its removal with a reason', () => {
    expect(accepts(parallelWaggleGroupEventSchema, { type: 'upserted', group: group() })).toBe(true)
    expect(
      accepts(parallelWaggleGroupEventSchema, {
        type: 'removed',
        groupId: 'group-1',
        reason: 'dissolved',
      }),
    ).toBe(true)
    expect(
      accepts(parallelWaggleGroupEventSchema, {
        type: 'removed',
        groupId: 'group-1',
        reason: 'lost',
      }),
    ).toBe(false)
    expect(
      accepts(parallelWaggleGroupEventSchema, { type: 'upserted', group: { id: 'group-1' } }),
    ).toBe(false)
  })
})
