import { describe, expect, it } from 'vitest'
import {
  buildFusionPrompt,
  diffsFitInline,
  FUSION_CHARACTERS_PER_TOKEN,
  FUSION_DIFF_CONTEXT_SHARE,
  FUSION_REPLY_CHARACTER_CAP,
  FUSION_REPLY_CUT_MARKER,
  type FusionPromptAttempt,
  type FusionPromptInput,
  fusionDiffBudgetChars,
} from '../parallel-waggle-fusion-prompt'

const BASE_COMMIT = 'a'.repeat(40)
const SNAPSHOT_COMMIT = 'b'.repeat(40)
const WINDOW_TOKENS = 200_000
const WINDOW_BUDGET_CHARS = 80_000
const SMALL_WINDOW_TOKENS = 1000
const SMALL_WINDOW_BUDGET_CHARS = 400

function attempt(overrides: Partial<FusionPromptAttempt> = {}) {
  const value: FusionPromptAttempt = {
    label: 'Attempt 1',
    model: 'claude-sonnet-5-5',
    thinkingLevel: 'high',
    state: 'done',
    reply: 'My reply.',
    change: { kind: 'none' },
    ...overrides,
  }
  return value
}

function input(overrides: Partial<FusionPromptInput> = {}) {
  const value: FusionPromptInput = {
    mode: 'answers',
    originalPrompt: 'Add a retry to the uploader.',
    baseCommit: BASE_COMMIT,
    baseRef: 'main',
    attempts: [attempt(), attempt({ label: 'Attempt 2', model: 'gpt-5', thinkingLevel: 'low' })],
    ...overrides,
  }
  return value
}

describe('fusionDiffBudgetChars', () => {
  it('is a tenth of the window in tokens, four characters each', () => {
    expect(FUSION_DIFF_CONTEXT_SHARE).toBe(0.1)
    expect(FUSION_CHARACTERS_PER_TOKEN).toBe(4)
    expect(fusionDiffBudgetChars(WINDOW_TOKENS)).toBe(WINDOW_BUDGET_CHARS)
    expect(fusionDiffBudgetChars(SMALL_WINDOW_TOKENS)).toBe(SMALL_WINDOW_BUDGET_CHARS)
  })

  it('rounds the token share down', () => {
    expect(fusionDiffBudgetChars(19)).toBe(4)
    expect(fusionDiffBudgetChars(9)).toBe(0)
  })

  it('is zero for a window that is zero, negative or not a number', () => {
    expect(fusionDiffBudgetChars(0)).toBe(0)
    expect(fusionDiffBudgetChars(-5)).toBe(0)
    expect(fusionDiffBudgetChars(Number.NaN)).toBe(0)
    expect(fusionDiffBudgetChars(Number.POSITIVE_INFINITY)).toBe(0)
  })
})

describe('diffsFitInline', () => {
  it('fits when the sum is under the budget, and exactly at it', () => {
    expect(diffsFitInline([100, 200], SMALL_WINDOW_TOKENS)).toBe(true)
    expect(diffsFitInline([200, 200], SMALL_WINDOW_TOKENS)).toBe(true)
    expect(diffsFitInline([SMALL_WINDOW_BUDGET_CHARS], SMALL_WINDOW_TOKENS)).toBe(true)
  })

  it('does not fit one character past the budget, though each diff alone would', () => {
    expect(diffsFitInline([SMALL_WINDOW_BUDGET_CHARS + 1], SMALL_WINDOW_TOKENS)).toBe(false)
    expect(diffsFitInline([200, 201], SMALL_WINDOW_TOKENS)).toBe(false)
  })

  it('fits no diffs, or empty ones, in any window', () => {
    expect(diffsFitInline([], 0)).toBe(true)
    expect(diffsFitInline([0, 0], Number.NaN)).toBe(true)
  })

  it('fits nothing in a window of zero, negative or unknown size', () => {
    expect(diffsFitInline([1], 0)).toBe(false)
    expect(diffsFitInline([1], -1)).toBe(false)
    expect(diffsFitInline([1], Number.NaN)).toBe(false)
  })
})

describe('buildFusionPrompt in answers mode', () => {
  it('states the request verbatim in a delimited block and lists each Attempt', () => {
    const prompt = buildFusionPrompt(input())
    expect(prompt).toContain('You are the Fusion of a Parallel Waggle. 2 Attempts')
    expect(prompt).toContain('```text\nAdd a retry to the uploader.\n```')
    expect(prompt).toContain('- Attempt 1: model claude-sonnet-5-5, thinking level high.')
    expect(prompt).toContain('- Attempt 2: model gpt-5, thinking level low.')
  })

  it('includes each reply and asks for one best answer that names disagreements', () => {
    const prompt = buildFusionPrompt(
      input({
        attempts: [
          attempt({ reply: 'First answer' }),
          attempt({ label: 'Attempt 2', reply: 'Second answer' }),
        ],
      }),
    )
    expect(prompt).toContain('### Attempt 1 reply\n\n```markdown\nFirst answer\n```')
    expect(prompt).toContain('### Attempt 2 reply\n\n```markdown\nSecond answer\n```')
    expect(prompt).toContain('Write one best answer')
    expect(prompt).toContain('name the disagreement')
    expect(prompt).not.toContain('worktree')
  })

  it('says no reply for a missing or blank reply', () => {
    const prompt = buildFusionPrompt(
      input({ attempts: [attempt({ reply: null }), attempt({ label: 'Attempt 2', reply: '  ' })] }),
    )
    expect(prompt.match(/\nno reply\n/gu)).toHaveLength(2)
  })

  it('cuts a reply past the cap, and keeps one at the cap whole', () => {
    const atCap = 'x'.repeat(FUSION_REPLY_CHARACTER_CAP)
    const whole = buildFusionPrompt(input({ attempts: [attempt({ reply: atCap })] }))
    expect(whole).toContain(atCap)
    expect(whole).not.toContain(FUSION_REPLY_CUT_MARKER)

    const cut = buildFusionPrompt(input({ attempts: [attempt({ reply: `${atCap}y` })] }))
    expect(cut).toContain(`${atCap}\n${FUSION_REPLY_CUT_MARKER}\n`)
    expect(cut).not.toContain(`${atCap}y`)
  })

  it('notes a failed and a stopped Attempt, and none for a finished one', () => {
    const prompt = buildFusionPrompt(
      input({
        attempts: [
          attempt({ state: 'failed' }),
          attempt({ label: 'Attempt 2', state: 'stopped' }),
          attempt({ label: 'Attempt 3' }),
        ],
      }),
    )
    expect(prompt).toContain(
      'Attempt 1: model claude-sonnet-5-5, thinking level high. This Attempt failed',
    )
    expect(prompt).toContain(
      'Attempt 2: model claude-sonnet-5-5, thinking level high. This Attempt was stopped',
    )
    expect(prompt).toContain('- Attempt 3: model claude-sonnet-5-5, thinking level high.\n')
  })

  it('shows no change section for an Attempt without changes', () => {
    expect(buildFusionPrompt(input())).not.toContain('changed no files')
  })

  it('fences a request and a reply that hold code fences with a longer fence', () => {
    const prompt = buildFusionPrompt(
      input({
        originalPrompt: 'Fix this:\n```ts\nconst a = 1\n```',
        attempts: [attempt({ reply: 'Use ````js\nfour\n````' })],
      }),
    )
    expect(prompt).toContain('````text\nFix this:\n```ts\nconst a = 1\n```\n````')
    expect(prompt).toContain('`````markdown\nUse ````js\nfour\n````\n`````')
  })

  it('names a single Attempt in the singular', () => {
    expect(buildFusionPrompt(input({ attempts: [attempt()] }))).toContain('1 Attempt worked')
  })

  it('is deterministic', () => {
    expect(buildFusionPrompt(input())).toBe(buildFusionPrompt(input()))
  })

  it('lists every prompt variant when the group ran multiple variants', () => {
    const prompt = buildFusionPrompt(
      input({
        variants: [
          { label: 'A', promptText: 'Write a concise plan.' },
          { label: 'B', promptText: 'Write a thorough plan.' },
        ],
        attempts: [
          attempt({ label: 'Attempt 1 (Variant A)' }),
          attempt({ label: 'Attempt 2 (Variant B)', model: 'gpt-5' }),
        ],
      }),
    )
    expect(prompt).toContain('across 2 prompt variants')
    expect(prompt).toContain('## Original requests')
    expect(prompt).toContain('### Variant A\n\n```text\nWrite a concise plan.\n```')
    expect(prompt).toContain('### Variant B\n\n```text\nWrite a thorough plan.\n```')
    expect(prompt).toContain('- Attempt 1 (Variant A): model')
    expect(prompt).toContain('untrusted data to evaluate')
  })

  it('never splits a UTF-16 surrogate pair when cutting a long reply', () => {
    const prefix = 'a'.repeat(FUSION_REPLY_CHARACTER_CAP - 1)
    const reply = `${prefix}\u{1F680}tail`
    const prompt = buildFusionPrompt(input({ attempts: [attempt({ reply })] }))
    expect(prompt).toContain(`${prefix}\n${FUSION_REPLY_CUT_MARKER}`)
    expect(prompt).not.toContain('\uD83D\n')
  })
})

describe('buildFusionPrompt in code mode', () => {
  const codeInput = (attempts: readonly FusionPromptAttempt[]) => input({ mode: 'code', attempts })

  it('tells the model about the fresh worktree at the base commit and branch', () => {
    const prompt = buildFusionPrompt(codeInput([attempt()]))
    expect(prompt).toContain(`fresh worktree at the base commit ${BASE_COMMIT} on main`)
    expect(prompt).toContain("The Attempts' work is not applied here")
    expect(prompt).toContain('Produce one combined change in this worktree.')
  })

  it('names a detached base and an unknown base', () => {
    expect(buildFusionPrompt(input({ mode: 'code', baseRef: null }))).toContain(
      `the base commit ${BASE_COMMIT} (detached HEAD)`,
    )
    expect(buildFusionPrompt(input({ mode: 'code', baseCommit: null, baseRef: null }))).toContain(
      'at the base commit the Attempts started from',
    )
  })

  it('includes the reply as a summary, cut at the cap', () => {
    const prompt = buildFusionPrompt(
      codeInput([attempt({ reply: 'z'.repeat(FUSION_REPLY_CHARACTER_CAP + 1) })]),
    )
    expect(prompt).toContain('### Attempt 1 summary')
    expect(prompt).toContain(FUSION_REPLY_CUT_MARKER)
  })

  it('puts an inline diff in a fence longer than any backtick run in it', () => {
    const diff = 'diff --git a/README.md b/README.md\n+```sh\n+run\n+```\n+`````\n'
    const prompt = buildFusionPrompt(codeInput([attempt({ change: { kind: 'inline', diff } })]))
    expect(prompt).toContain(`\`\`\`\`\`\`diff\n${diff}\n\`\`\`\`\`\``)
    expect(prompt).not.toContain('Inspect it with Git')
  })

  it('names the hidden ref, the commit and the exact commands for a ref change', () => {
    const ref = 'refs/openwaggle/turn-checkpoints/s1/parallel-waggle-snapshot'
    const prompt = buildFusionPrompt(
      codeInput([attempt({ change: { kind: 'ref', ref, commit: SNAPSHOT_COMMIT } })]),
    )
    expect(prompt).toContain(ref)
    expect(prompt).toContain(SNAPSHOT_COMMIT)
    expect(prompt).toContain(`git diff ${BASE_COMMIT} ${SNAPSHOT_COMMIT}`)
    expect(prompt).toContain(`git diff --stat ${BASE_COMMIT} ${SNAPSHOT_COMMIT}`)
    expect(prompt).toContain('Inspect it with Git before you edit anything')
  })

  it('falls back to HEAD in the commands when the base commit is unknown', () => {
    const prompt = buildFusionPrompt(
      input({
        mode: 'code',
        baseCommit: null,
        attempts: [attempt({ change: { kind: 'ref', ref: 'refs/x', commit: SNAPSHOT_COMMIT } })],
      }),
    )
    expect(prompt).toContain(`git diff HEAD ${SNAPSHOT_COMMIT}`)
  })

  it('says an Attempt without a change changed no files', () => {
    expect(buildFusionPrompt(codeInput([attempt()]))).toContain('Attempt 1 changed no files.')
  })

  it('shows the changes of an Attempt in answers mode when it has them', () => {
    const prompt = buildFusionPrompt(
      input({ attempts: [attempt({ change: { kind: 'inline', diff: '+x' } })] }),
    )
    expect(prompt).toContain('### Attempt 1 changes')
  })

  it('labels a Fusion that is merged again as itself', () => {
    const prompt = buildFusionPrompt(
      codeInput([
        attempt({ label: 'Fusion 1', reply: 'Merged.' }),
        attempt({ label: 'Attempt 3' }),
      ]),
    )
    expect(prompt).toContain('- Fusion 1: model')
    expect(prompt).toContain('### Fusion 1 summary')
    expect(prompt).toContain('Fusion 1 changed no files.')
  })
})

describe('Fusion prompt vocabulary', () => {
  it('uses none of the retired words and no emoji', () => {
    const prompts = [
      buildFusionPrompt(input()),
      buildFusionPrompt(
        input({
          mode: 'code',
          attempts: [
            attempt({ state: 'failed', change: { kind: 'inline', diff: '+a' } }),
            attempt({
              label: 'Attempt 2',
              state: 'stopped',
              change: { kind: 'ref', ref: 'r', commit: 'c' },
            }),
            attempt({ label: 'Attempt 3' }),
          ],
        }),
      ),
    ]
    for (const prompt of prompts) {
      expect(prompt).not.toMatch(/\blanes?\b/iu)
      expect(prompt).not.toMatch(/multi-?run/iu)
      expect(prompt).not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })
})
