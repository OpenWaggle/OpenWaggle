import { isMatching, P } from '@diegogbrisa/ts-match'
import type {
  ChangeRequestCheckLog,
  ChangeRequestDiffFile,
} from '@shared/types/change-request-hosted'
import { describe, expect, it, vi } from 'vitest'
import { ok } from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import {
  jsonBytes,
  PULL_REQUEST_RESULT_LIMIT_BYTES,
  PULL_REQUEST_SECTIONS_BYTES,
} from '../pull-request-tool-result'
import { parsed, pullRequestToolsHarness } from './pull-request-tools.test-harness'

const bytes = (text: string) => new TextEncoder().encode(text).byteLength

function file(path: string) {
  const changed: ChangeRequestDiffFile = {
    path,
    previousPath: null,
    change: 'modified',
    additions: 100,
    deletions: 0,
  }
  return changed
}

describe('pull_request_read diff over several files', () => {
  it('shows the patches that fit and names every other file of the page', async () => {
    const paths = Array.from({ length: 14 }, (_, index) => `src/file-${String(index)}.ts`)
    const filePatch = vi.fn(async (_target: unknown, input: { readonly path: string }) =>
      ok({ path: input.path, patch: `${input.path}\n${'+x\n'.repeat(1_700)}`, truncated: false }),
    )
    const { run } = pullRequestToolsHarness({
      capabilities: { diff: true },
      driver: {
        diffFiles: async () => ok({ files: paths.map(file), nextCursor: null }),
        filePatch,
      },
    })

    const result = await run('pull_request_read', { number: 7, sections: ['diff'] })

    expect(bytes(result.text)).toBeLessThanOrEqual(PULL_REQUEST_RESULT_LIMIT_BYTES)
    const answer = parsed(result)
    if (!isMatching({ diff: { patches: P.array({ path: P.string }) } }, answer)) {
      throw new Error(`No patches in ${result.text.slice(0, 200)}`)
    }
    const shown = answer.diff.patches.map((patch) => patch.path)
    expect(shown.length).toBeGreaterThan(1)
    expect(shown).toEqual(paths.slice(0, shown.length))
    expect(answer).toMatchObject({
      diff: {
        notShown: paths.slice(shown.length),
        cut: 'Read diff with path for one of notShown.',
        nextCursor: null,
      },
    })
    // Ten patches are read at once; the files past them are named, not read.
    expect(filePatch).toHaveBeenCalledTimes(10)
  })
})

describe('pull_request_checks logs of several checks', () => {
  it('gives each log an even share and keeps the tail of a long one', async () => {
    const logs: ChangeRequestCheckLog[] = [
      {
        checkId: 'c1',
        name: 'lint',
        url: null,
        log: 'lint passed',
        truncated: false,
        detail: null,
      },
      {
        checkId: 'c2',
        name: 'test',
        url: null,
        log: `HEAD-LINE\n${'noise\n'.repeat(20_000)}TAIL-LINE`,
        truncated: true,
        detail: null,
      },
      {
        checkId: 'c3',
        name: 'build',
        url: null,
        log: `${'b'.repeat(6_000)}END`,
        truncated: false,
        detail: null,
      },
    ]
    const checkLogs = vi.fn(async () => ok(logs))
    const { run } = pullRequestToolsHarness({
      capabilities: { checks: true, checkLogs: true },
      driver: { checkLogs },
    })

    const result = await run('pull_request_checks', {
      number: 7,
      action: 'logs',
      checkIds: ['c1', 'c2', 'c3'],
    })

    expect(checkLogs).toHaveBeenCalledWith(expect.anything(), {
      checkIds: ['c1', 'c2', 'c3'],
      tailLines: 80,
    })
    expect(bytes(result.text)).toBeLessThanOrEqual(PULL_REQUEST_RESULT_LIMIT_BYTES)
    const answer = parsed(result)
    if (!isMatching({ logs: P.array({ checkId: P.string, log: P.string }) }, answer)) {
      throw new Error(`No logs in ${result.text.slice(0, 200)}`)
    }
    const [lint, test, build] = answer.logs
    const share = Math.floor(PULL_REQUEST_SECTIONS_BYTES / 3)
    expect(lint).toMatchObject({ checkId: 'c1', log: 'lint passed' })
    expect(build).toMatchObject({ checkId: 'c3', log: `${'b'.repeat(6_000)}END` })
    expect(test?.log).toMatch(/^\[\d+ earlier characters cut\] \.\.\./u)
    expect(test?.log).toMatch(/TAIL-LINE$/u)
    expect(test?.log).not.toContain('HEAD-LINE')
    expect(jsonBytes(test?.log)).toBeLessThanOrEqual(share)
    expect(jsonBytes(test?.log)).toBeGreaterThan(share / 2)
    expect(test).toMatchObject({ earlierLinesOnHost: true })
  })
})
