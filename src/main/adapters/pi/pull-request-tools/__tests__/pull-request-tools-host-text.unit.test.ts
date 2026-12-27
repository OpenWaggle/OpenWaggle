import type { ChangeRequestComment } from '@shared/types/change-request-conversation'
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

/** HOST_TEXT_MEMBERS in pull-request-tool-result.ts: names reserved for host text. */
const RESERVED = ['error', 'detail', 'notice', 'message']

/** Every member name in a JSON value, at any depth. */
function memberNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(memberNames)
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, item]) => [key, ...memberNames(item)])
}

function aComment(id: string) {
  const entry: ChangeRequestComment = {
    id,
    kind: 'comment',
    author: { login: 'ana' },
    body: 'Looks good.',
    createdAt: 't',
    editedAt: null,
    url: null,
  }
  return entry
}

describe('the names reserved for host text', () => {
  // pull-request-tool-result.ts, HOST_TEXT_MEMBERS: a content member under one of these names
  // would be cut and redacted as host text. No call below has host text to give.
  it('names no content member of a successful answer error, detail, notice or message', async () => {
    const { run } = pullRequestToolsHarness({
      capabilities: {
        activity: true,
        checks: true,
        checkLogs: true,
        diff: true,
        create: true,
        edit: true,
        listStates: ['open'],
      },
      driver: {
        list: async () => ok({ items: [detail({ number: 7 })], nextCursor: null }),
        activity: async () =>
          ok({
            conversation: [aComment('c1')],
            reviewThreads: [
              {
                id: 't1',
                path: 'a.ts',
                line: 1,
                side: 'right' as const,
                resolved: false,
                outdated: false,
                comments: [aComment('t1-c')],
              },
            ],
            timeline: [],
            truncated: false,
          }),
        checks: async () =>
          ok({
            headCommit: 'abc',
            state: 'failing' as const,
            checks: [
              { id: 'ci', name: 'CI', status: 'failed' as const, url: null, description: 'Red.' },
            ],
          }),
        checkLogs: async () =>
          ok([
            { checkId: 'ci', name: 'CI', url: null, log: 'boom', truncated: false, detail: null },
          ]),
        diffFiles: async () =>
          ok({
            files: [
              {
                path: 'a.ts',
                previousPath: null,
                change: 'modified' as const,
                additions: 1,
                deletions: 1,
              },
            ],
            nextCursor: null,
          }),
        filePatch: async () => ok({ path: 'a.ts', patch: '+a', truncated: false }),
        create: vi.fn(async () => ok(detail())),
        update: vi.fn(async () => ok(null)),
      },
    })

    const answers = [
      await run('pull_request_read', {
        number: 7,
        sections: ['summary', 'conversation', 'threads', 'checks', 'files', 'diff'],
        path: 'a.ts',
      }),
      await run('pull_request_list', {}),
      await run('pull_request_checks', { number: 7, action: 'logs', checkIds: ['ci'] }),
      await run('pull_request_create', { title: 'Fix' }),
      await run('pull_request_respond', { number: 7, action: 'comment', body: 'Done.' }),
      await run('pull_request_update', { number: 7, title: 'Better' }),
    ]

    expect(answers.map((answer) => answer.isError)).toEqual(answers.map(() => false))
    const names = answers.flatMap((answer) => memberNames(parsed(answer)))
    expect(names.filter((name) => RESERVED.includes(name))).toEqual([])
  })
})
