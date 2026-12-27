import { describe, expect, it, vi } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import { parsed, pullRequestToolsHarness } from './pull-request-tools.test-harness'

/*
 * Host text inside a success answer, as a failure's message: without credentials and cut
 * (pull-request-tool-result.ts, toolOutput). Each path below carried it as the driver gave it.
 */

const TOKEN = `glpat-${'q7Hk'.repeat(6)}`
const SAID = `The host said ${TOKEN}.`
const LONG = 'y'.repeat(5_000)
/** The cut keeps 2,000 characters and a note of what it cut. */
const CUT_AT = 2_000

function failing(message: string) {
  return async () => ({ ok: false as const, code: 'unknown' as const, message })
}

function expectGuarded(text: string) {
  expect(text).not.toContain(TOKEN)
  expect(text).toContain('[REDACTED_TOKEN]')
}

describe('host text inside a pull request tool success', () => {
  // pull-request-tool-read.ts, failureOf: `{ error: failure.message }`.
  it('redacts and cuts a section that failed beside one that was read', async () => {
    const { run } = pullRequestToolsHarness({
      capabilities: { activity: true },
      driver: { activity: failing(`${SAID} ${LONG}`) },
    })

    const result = await run('pull_request_read', {
      number: 7,
      sections: ['summary', 'conversation'],
    })

    expect(result.isError).toBe(false)
    expectGuarded(result.text)
    const kept = `The host said [REDACTED_TOKEN]. `
    const cut = kept.length + LONG.length - CUT_AT
    expect(parsed(result)).toMatchObject({
      conversation: {
        error: `${kept}${LONG.slice(0, CUT_AT - kept.length)}... [${String(cut)} more characters cut]`,
      },
    })
  })

  // pull-request-tool-update.ts: a partial update answered `error: outcome.message`.
  it('redacts the error of a partial update', async () => {
    const { run } = pullRequestToolsHarness({
      capabilities: { edit: true, labels: true },
      driver: {
        update: vi.fn(async () => ok(null)),
        setLabels: failing(SAID),
        labelCandidates: async () => ok({ candidates: [], truncated: false }),
      },
    })

    const result = await run('pull_request_update', { number: 7, title: 'B', addLabels: ['p9'] })

    expect(result.isError).toBe(false)
    expectGuarded(result.text)
  })

  // pull-request-tool-checks.ts, rerun: each `detail` went out as the driver gave it.
  it('redacts why a check was not re-run', async () => {
    const { run } = pullRequestToolsHarness({
      capabilities: { rerunChecks: true },
      driver: {
        rerunChecks: async () => ok([{ checkId: 'c1', rerun: false, detail: SAID }]),
      },
    })

    const result = await run('pull_request_checks', {
      number: 7,
      action: 'rerun',
      checkIds: ['c1'],
    })

    expect(result.isError).toBe(false)
    expectGuarded(result.text)
  })

  // pull-request-tool-create.ts and pull-request-tool-respond.ts passed `notice` on.
  it('redacts the notice of a create and of a comment', async () => {
    const { run } = pullRequestToolsHarness({
      capabilities: { create: true, comment: true },
      driver: {
        create: vi.fn(async () => ({ ...ok(detail()), notice: SAID })),
        comment: vi.fn(async () => ({ ok: true as const, value: null, notice: SAID })),
      },
    })

    const created = await run('pull_request_create', { title: 'Fix' })
    const commented = await run('pull_request_respond', {
      number: 7,
      action: 'comment',
      body: 'Done.',
    })

    expect([created.isError, commented.isError]).toEqual([false, false])
    expectGuarded(created.text)
    expectGuarded(commented.text)
  })

  // pull-request-tools-extension.ts, output: a thrown error was redacted but not cut.
  it('redacts and cuts an error a tool throws', async () => {
    const { run, backend } = pullRequestToolsHarness()
    backend.openWorkingTree.mockRejectedValue(new Error(`${SAID} ${LONG}`))

    const result = await run('pull_request_create', { title: 'Fix' })

    expect(result.isError).toBe(true)
    expectGuarded(result.text)
    expect(result.text.length).toBeLessThan(CUT_AT + SAID.length)
  })
})
