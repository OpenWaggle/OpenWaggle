import { describe, expect, it } from 'vitest'
import {
  addParallelWaggleAttemptCommandSchema,
  createParallelWaggleGroupCommandSchema,
  keepParallelWaggleMemberCommandSchema,
  parallelWaggleKeepOutcomeSchema,
  parallelWaggleOutcomeSchema,
  startParallelWaggleFusionCommandSchema,
} from '../parallel-waggle-commands'
import { accepts, createCommand, group, MODEL, OTHER_MODEL } from './parallel-waggle.test-support'

describe('Parallel Waggle commands', () => {
  it('creates a group from the composer message, models and overrides', () => {
    expect(accepts(createParallelWaggleGroupCommandSchema, createCommand())).toBe(true)
    expect(
      accepts(
        createParallelWaggleGroupCommandSchema,
        createCommand({
          projectPath: null,
          workspace: 'shared-folder',
          fusion: { autoFuse: true, fusionModel: OTHER_MODEL, fusionThinkingLevel: 'high' },
          title: 'Compare answers',
        }),
      ),
    ).toBe(true)
  })

  it('carries the prepared attachments the composer sends', () => {
    const attachment = {
      id: 'attachment-1',
      kind: 'text',
      name: 'notes.txt',
      path: '/tmp/notes.txt',
      mimeType: 'text/plain',
      sizeBytes: 12,
      extractedText: 'some notes',
    }
    const withFile = createCommand({ prompt: { text: '', attachments: [attachment] } })
    expect(accepts(createParallelWaggleGroupCommandSchema, withFile)).toBe(true)
    const tooMany = createCommand({
      prompt: { text: 'Hi', attachments: Array.from({ length: 6 }, () => attachment) },
    })
    expect(accepts(createParallelWaggleGroupCommandSchema, tooMany)).toBe(false)
  })

  it.each([
    ['a single Attempt', { models: [{ model: MODEL, thinkingLevel: 'high', attempts: 1 }] }],
    ['an empty message with no attachment', { prompt: { text: '  ', attachments: [] } }],
    ['no idempotency key', { idempotencyKey: '' }],
    [
      'automatic Fusion without a model',
      { fusion: { autoFuse: true, fusionModel: null, fusionThinkingLevel: 'low' } },
    ],
    ['an unknown workspace', { workspace: 'cloud' }],
    ['an empty project path', { projectPath: '' }],
  ])('refuses a new group with %s', (_label, overrides) => {
    expect(accepts(createParallelWaggleGroupCommandSchema, createCommand(overrides))).toBe(false)
  })

  it('adds Attempts of one model to a group', () => {
    const command = {
      idempotencyKey: 'key-2',
      groupId: 'group-1',
      selection: { model: MODEL, thinkingLevel: 'low', attempts: 3 },
    }
    expect(accepts(addParallelWaggleAttemptCommandSchema, command)).toBe(true)
    expect(
      accepts(addParallelWaggleAttemptCommandSchema, {
        ...command,
        selection: { ...command.selection, attempts: 9 },
      }),
    ).toBe(false)
  })

  it('fuses two or more members, each once', () => {
    const command = {
      idempotencyKey: 'key-3',
      groupId: 'group-1',
      memberIds: ['attempt-1', 'attempt-2'],
      model: OTHER_MODEL,
      thinkingLevel: 'high',
    }
    expect(accepts(startParallelWaggleFusionCommandSchema, command)).toBe(true)
    expect(
      accepts(startParallelWaggleFusionCommandSchema, { ...command, memberIds: ['attempt-1'] }),
    ).toBe(false)
    expect(
      accepts(startParallelWaggleFusionCommandSchema, {
        ...command,
        memberIds: ['attempt-1', 'attempt-1'],
      }),
    ).toBe(false)
    expect(accepts(startParallelWaggleFusionCommandSchema, { ...command, model: 'gpt-5' })).toBe(
      false,
    )
  })

  it('keeps one member and says whether to remove the other worktrees', () => {
    const command = { groupId: 'group-1', memberId: 'attempt-1', removeOtherWorktrees: false }
    expect(accepts(keepParallelWaggleMemberCommandSchema, command)).toBe(true)
    expect(
      accepts(keepParallelWaggleMemberCommandSchema, { groupId: 'group-1', memberId: 'attempt-1' }),
    ).toBe(false)
  })
})

describe('Parallel Waggle outcomes', () => {
  it('answers a command that took effect with the group afterwards, or none', () => {
    expect(
      accepts(parallelWaggleOutcomeSchema, {
        status: 'applied',
        group: group(),
        createdMemberIds: ['attempt-3'],
      }),
    ).toBe(true)
    expect(
      accepts(parallelWaggleOutcomeSchema, {
        status: 'applied',
        group: null,
        createdMemberIds: [],
      }),
    ).toBe(true)
  })

  it('answers a command it refused with a code and a sentence', () => {
    const refused = { status: 'refused', code: 'not-implemented', message: 'Not yet.' }
    expect(accepts(parallelWaggleOutcomeSchema, refused)).toBe(true)
    expect(accepts(parallelWaggleKeepOutcomeSchema, refused)).toBe(true)
    expect(accepts(parallelWaggleOutcomeSchema, { ...refused, code: 'nope' })).toBe(false)
    expect(accepts(parallelWaggleOutcomeSchema, { ...refused, message: '' })).toBe(false)
  })

  it('answers Keep with the Session that stayed and what became of the worktrees', () => {
    const kept = {
      status: 'applied',
      keptSessionId: 'session-attempt-1',
      worktrees: { removed: 1, kept: 1, keptReasons: ['It has changes.'] },
    }
    expect(accepts(parallelWaggleKeepOutcomeSchema, kept)).toBe(true)
    expect(
      accepts(parallelWaggleKeepOutcomeSchema, {
        ...kept,
        worktrees: { removed: -1, kept: 0, keptReasons: [] },
      }),
    ).toBe(false)
    expect(
      accepts(parallelWaggleKeepOutcomeSchema, { ...kept, worktrees: { removed: 1, kept: 1 } }),
    ).toBe(false)
  })
})
