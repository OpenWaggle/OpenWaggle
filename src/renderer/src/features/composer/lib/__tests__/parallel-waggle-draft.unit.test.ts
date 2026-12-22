import { LineupId, SupportedModelId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import {
  createGroupCommand,
  EMPTY_PARALLEL_WAGGLE_DRAFT,
  effectiveSettings,
  lineupWasEdited,
  parallelFuseLabel,
  parallelSendBlock,
  withModelAdded,
  withModelPatched,
  withModelRemoved,
} from '../parallel-waggle-draft'
import {
  totalGroupAttempts,
  withVariantAdded,
  withVariantRemoved,
  withVariantSwitched,
} from '../parallel-waggle-variants'

const OPUS = SupportedModelId('anthropic/opus')
const SOL = SupportedModelId('openai/sol')
const LEVELS = ['off', 'low', 'medium', 'high'] as const
const DEFAULTS = {
  workspace: 'separate-worktrees',
  autoFuse: false,
  fusionModel: null,
  fusionThinkingLevel: 'medium',
} as const

function draftOf(...models: [typeof OPUS, number][]) {
  return models.reduce(
    (draft, [model, attempts]) => {
      const added = withModelAdded(draft, model, LEVELS)
      return withModelPatched(added, added.models.length - 1, { attempts })
    },
    { ...EMPTY_PARALLEL_WAGGLE_DRAFT },
  )
}

describe('the composer Parallel Waggle draft', () => {
  it('adds a model once, then one more Attempt, never past four of it or sixteen in all', () => {
    let draft = withModelAdded(EMPTY_PARALLEL_WAGGLE_DRAFT, OPUS, LEVELS)
    expect(draft.models).toEqual([{ model: OPUS, thinkingLevel: 'medium', attempts: 1 }])

    for (let attempt = 0; attempt < 6; attempt++) draft = withModelAdded(draft, OPUS, LEVELS)
    expect(draft.models[0]?.attempts).toBe(4)

    const full = draftOf(
      [OPUS, 4],
      [SOL, 4],
      [SupportedModelId('a/b'), 4],
      [SupportedModelId('a/c'), 4],
    )
    expect(withModelAdded(full, SupportedModelId('a/d'), LEVELS)).toBe(full)
  })

  it('starts a model at the highest level it has when it lacks medium', () => {
    const draft = withModelAdded(EMPTY_PARALLEL_WAGGLE_DRAFT, OPUS, ['off', 'high'])
    expect(draft.models[0]?.thinkingLevel).toBe('high')
  })

  it.each([
    { name: 'nothing yet', draft: draftOf(), block: 'too-few' },
    { name: 'one attempt', draft: draftOf([OPUS, 1]), block: 'too-few' },
    { name: 'two attempts of one model', draft: draftOf([OPUS, 2]), block: null },
    { name: 'two models', draft: draftOf([OPUS, 1], [SOL, 1]), block: null },
  ])('gates Send on two Attempts in all: $name', ({ draft, block }) => {
    expect(parallelSendBlock(draft, DEFAULTS)).toBe(block)
  })

  it('needs a Fusion model once this message turns auto-fuse on without one', () => {
    const draft = { ...draftOf([OPUS, 2]), overrides: { autoFuse: true } }
    expect(parallelSendBlock(draft, DEFAULTS)).toBe('fusion-model')
    expect(parallelSendBlock(draft, { ...DEFAULTS, fusionModel: SOL })).toBeNull()
  })

  it('words the fuse control from the page default and this message override', () => {
    expect(parallelFuseLabel(effectiveSettings(DEFAULTS, {}))).toBe('Fuse later')
    expect(parallelFuseLabel(effectiveSettings(DEFAULTS, { autoFuse: true }))).toBe('Auto-fuse')
    expect(parallelFuseLabel(effectiveSettings({ ...DEFAULTS, autoFuse: true }, {}))).toBe(
      'Auto-fuse',
    )
  })

  it('knows a lineup was edited only when its chips differ from what it saved', () => {
    const saved = draftOf([OPUS, 1], [SOL, 2])
    const fromLineup = {
      ...saved,
      lineup: { id: LineupId('lineup'), name: 'Pair', models: saved.models },
    }
    expect(lineupWasEdited(fromLineup)).toBe(false)
    expect(lineupWasEdited(withModelPatched(fromLineup, 0, { attempts: 3 }))).toBe(true)
    expect(lineupWasEdited(withModelPatched(fromLineup, 1, { thinkingLevel: 'high' }))).toBe(true)
    // Removing the last chip leaves nothing of the lineup to compare with.
    const single = {
      ...draftOf([OPUS, 1]),
      lineup: { id: LineupId('lineup'), name: 'Solo', models: [] },
    }
    expect(withModelRemoved(single, 0).lineup).toBeNull()
  })

  it('leaves what this message did not change out of the command, so the page defaults apply', () => {
    const base = {
      idempotencyKey: 'key',
      projectPath: '/repo',
      prompt: { text: 'Go', attachments: [] },
      defaults: DEFAULTS,
    }
    const plain = createGroupCommand({ ...base, draft: draftOf([OPUS, 1], [SOL, 1]) })
    expect(plain).not.toHaveProperty('workspace')
    expect(plain).not.toHaveProperty('fusion')

    const overridden = createGroupCommand({
      ...base,
      draft: { ...draftOf([OPUS, 1], [SOL, 1]), overrides: { workspace: 'shared-folder' } },
    })
    expect(overridden.workspace).toBe('shared-folder')
    expect(overridden).not.toHaveProperty('fusion')
  })

  it('adds, switches and removes A/B prompt variants and emits variants on createGroupCommand', () => {
    const start = draftOf([OPUS, 1])
    const added = withVariantAdded(start, 'Prompt A')
    expect(added.editorText).toBe('Prompt A')
    expect(added.draft.variants?.map((variant) => variant.label)).toEqual(['A', 'B'])
    expect(totalGroupAttempts(added.draft)).toBe(2)
    expect(parallelSendBlock(added.draft, DEFAULTS)).toBeNull()

    const switchedBack = withVariantSwitched(added.draft, 0, 'Prompt B refined')
    expect(switchedBack.editorText).toBe('Prompt A')
    expect(switchedBack.draft.variants?.[1]?.text).toBe('Prompt B refined')

    const command = createGroupCommand({
      idempotencyKey: 'key-ab',
      projectPath: '/repo',
      prompt: { text: 'Prompt A edited', attachments: [] },
      draft: switchedBack.draft,
      defaults: DEFAULTS,
    })
    expect(command.variants).toEqual([
      {
        label: 'A',
        prompt: { text: 'Prompt A edited', attachments: [] },
        models: [{ model: OPUS, thinkingLevel: 'medium', attempts: 1 }],
      },
      {
        label: 'B',
        prompt: { text: 'Prompt B refined', attachments: [] },
        models: [{ model: OPUS, thinkingLevel: 'medium', attempts: 1 }],
      },
    ])

    const collapsed = withVariantRemoved(switchedBack.draft, 1, 'Prompt A edited')
    expect(collapsed.draft.variants).toBeUndefined()
    expect(collapsed.editorText).toBe('Prompt A edited')
  })
})
