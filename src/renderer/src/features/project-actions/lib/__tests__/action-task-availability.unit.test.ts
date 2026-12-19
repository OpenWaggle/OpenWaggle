import { ACTION_DEFINITION_LIMITS } from '@shared/types/action-definitions'
import { describe, expect, it } from 'vitest'
import { TEST_TASK } from '../../components/__tests__/native-action-fixtures'
import { actionTaskUnavailable } from '../action-task-availability'

describe('saved task availability', () => {
  it('distinguishes the same task name in different workspace packages and runner environments', () => {
    const invocation = { type: 'task', task: TEST_TASK.reference } as const
    expect(
      actionTaskUnavailable(invocation, { tasks: [TEST_TASK], diagnostics: [] }),
    ).toBeUndefined()
    expect(
      actionTaskUnavailable(invocation, {
        tasks: [{ ...TEST_TASK, reference: { ...TEST_TASK.reference, directory: 'other' } }],
        diagnostics: [],
      }),
    ).toMatch(/no longer available/)
    expect(
      actionTaskUnavailable(invocation, {
        tasks: [{ ...TEST_TASK, unavailableReason: 'Runner missing' }],
        diagnostics: [],
      }),
    ).toBe('Runner missing')
    expect(actionTaskUnavailable(invocation, undefined)).toBeUndefined()
  })

  it('keeps missing tasks undecided while discovery is incomplete', () => {
    const invocation = { type: 'task', task: TEST_TASK.reference } as const
    const other = { ...TEST_TASK, reference: { ...TEST_TASK.reference, task: 'other' } }
    expect(
      actionTaskUnavailable(invocation, {
        tasks: [other],
        diagnostics: [{ source: 'package.json', message: 'Could not read manifest' }],
      }),
    ).toBeUndefined()
    expect(
      actionTaskUnavailable(invocation, {
        tasks: Array.from({ length: ACTION_DEFINITION_LIMITS.DISCOVERED_TASKS }, () => other),
        diagnostics: [],
      }),
    ).toBeUndefined()
  })
})

describe('a saved task discovery refuses on purpose', () => {
  const invocation = { type: 'task', task: TEST_TASK.reference } as const

  it('gives the refusal reason instead of "no longer available"', () => {
    expect(
      actionTaskUnavailable(invocation, {
        tasks: [],
        diagnostics: [],
        refused: [
          {
            reference: TEST_TASK.reference,
            refusal: { type: 'not-a-workspace', directory: 'website', declaredIn: 'package.json' },
          },
        ],
      }),
    ).toBe(
      'website is not a workspace of this project. Add it to "workspaces" in package.json to run its scripts.',
    )
  })

  it('names pnpm-workspace.yaml and an excluding pattern', () => {
    const refusal = {
      type: 'not-a-workspace',
      directory: 'website',
      declaredIn: 'pnpm-workspace.yaml',
    } as const
    const refused = (excludedBy?: string) => ({
      tasks: [],
      diagnostics: [],
      refused: [
        {
          reference: TEST_TASK.reference,
          refusal: { ...refusal, ...(excludedBy === undefined ? {} : { excludedBy }) },
        },
      ],
    })
    expect(actionTaskUnavailable(invocation, refused())).toBe(
      'website is not a workspace of this project. Add it to "packages" in pnpm-workspace.yaml to run its scripts.',
    )
    expect(actionTaskUnavailable(invocation, refused('!website'))).toBe(
      'website is not a workspace of this project, because "!website" in pnpm-workspace.yaml leaves it out. Remove that pattern to run its scripts.',
    )
  })

  it('keeps "no longer available" for a task refused under another reference', () => {
    expect(
      actionTaskUnavailable(invocation, {
        tasks: [],
        diagnostics: [],
        refused: [
          {
            reference: { ...TEST_TASK.reference, task: 'build' },
            refusal: { type: 'not-a-workspace', directory: 'website', declaredIn: 'package.json' },
          },
        ],
      }),
    ).toBe('This saved task is no longer available in the workspace.')
  })
})
