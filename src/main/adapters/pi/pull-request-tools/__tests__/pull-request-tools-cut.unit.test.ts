import { isMatching, P } from '@diegogbrisa/ts-match'
import type { ChangeRequestDiffFile } from '@shared/types/change-request-hosted'
import { describe, expect, it, vi } from 'vitest'
import type { ChangeRequestListInput } from '../../../../ports/change-request-driver'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import { PULL_REQUEST_RESULT_LIMIT_BYTES } from '../pull-request-tool-result'
import { parsed, pullRequestToolsHarness } from './pull-request-tools.test-harness'

/*
 * The 32 KB cut where whole rows are left out: the answer says how many and how to get them, and
 * a cursor comes only with a whole page, since it would page past the rows left out.
 */

const bytes = (text: string) => new TextEncoder().encode(text).byteLength

/** `count` requests of about 470 bytes each as a list row. */
function requests(count: number) {
  return Array.from({ length: count }, (_, index) =>
    detail({ number: index + 1, title: `Request ${String(index + 1)} ${'t'.repeat(300)}` }),
  )
}

/** `count` changed files of about 175 bytes each as a files row. */
function files(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const file: ChangeRequestDiffFile = {
      path: `src/${'deep/'.repeat(18)}file-${String(index).padStart(3, '0')}.ts`,
      previousPath: null,
      change: 'modified',
      additions: 1,
      deletions: 1,
    }
    return file
  })
}

/** The array under `key` in an answer, or under `section` and then `key`. */
function rowsOf(value: unknown, key: string, section?: string) {
  const holder =
    section === undefined ? value : isMatching({ [section]: P.any }, value) ? value[section] : null
  return (isMatching({ [key]: P.array(P.any) }, holder) ? holder[key] : undefined) ?? []
}

describe('pull_request_list over 32 KB', () => {
  const list = vi.fn(async (input: ChangeRequestListInput) =>
    ok({ items: requests(100).slice(0, input.limit), nextCursor: 'page-3' }),
  )

  it('leaves out the last rows with no nextCursor, and names a limit whose page fits', async () => {
    const { run } = pullRequestToolsHarness({ driver: { list } })

    const cut = await run('pull_request_list', { limit: 100, cursor: 'page-2' })

    expect(bytes(cut.text)).toBeLessThanOrEqual(PULL_REQUEST_RESULT_LIMIT_BYTES)
    const kept = rowsOf(parsed(cut), 'requests').length
    expect(kept).toBeGreaterThan(0)
    expect(kept).toBeLessThan(100)
    expect(parsed(cut)).not.toHaveProperty('nextCursor')
    expect(parsed(cut)).toMatchObject({
      cut: `${String(100 - kept)} requests of this page were left out to keep the answer under 32 KB. Ask again with limit ${String(kept)} and the same cursor; that answer has a nextCursor for the rest.`,
    })

    const fits = await run('pull_request_list', { limit: kept, cursor: 'page-2' })

    expect(rowsOf(parsed(fits), 'requests')).toHaveLength(kept)
    expect(parsed(fits)).toMatchObject({ nextCursor: 'page-3' })
    expect(parsed(fits)).not.toHaveProperty('cut')
  })
})

describe('pull_request_read files over 32 KB', () => {
  const harness = (count: number) =>
    pullRequestToolsHarness({
      capabilities: { diff: true },
      driver: {
        diffFiles: async () => ok({ files: files(count), nextCursor: '3' }),
        filePatch: async () => ok({ path: 'a.ts', patch: '+a', truncated: false }),
      },
    })

  it('leaves out rows of a page shared with other sections, and says to read files alone', async () => {
    const { run } = harness(120)

    const shared = await run('pull_request_read', {
      number: 7,
      sections: ['summary', 'files'],
      cursor: '2',
    })

    const kept = rowsOf(parsed(shared), 'files', 'files').length
    expect(kept).toBeGreaterThan(0)
    expect(kept).toBeLessThan(120)
    expect(parsed(shared)).not.toHaveProperty('files.nextCursor')
    expect(parsed(shared)).toMatchObject({
      files: {
        cut: `${String(120 - kept)} files of this page were left out to keep the answer under 32 KB. Read files alone with the same cursor for more room; that answer has a nextCursor for the rest.`,
      },
    })

    const alone = await run('pull_request_read', { number: 7, sections: ['files'], cursor: '2' })

    expect(rowsOf(parsed(alone), 'files', 'files')).toHaveLength(120)
    expect(parsed(alone)).toMatchObject({ files: { nextCursor: '3' } })
    expect(parsed(alone)).not.toHaveProperty('files.cut')
  })

  it('sends a page too long even alone to the url, with no nextCursor', async () => {
    const { run } = harness(400)

    const result = await run('pull_request_read', { number: 7, sections: ['files'] })

    expect(bytes(result.text)).toBeLessThanOrEqual(PULL_REQUEST_RESULT_LIMIT_BYTES)
    const kept = rowsOf(parsed(result), 'files', 'files').length
    expect(parsed(result)).not.toHaveProperty('files.nextCursor')
    expect(parsed(result)).toMatchObject({
      files: {
        cut: `${String(400 - kept)} files of this page were left out to keep the answer under 32 KB. Open the request's url for the whole list.`,
      },
    })
  })
})
