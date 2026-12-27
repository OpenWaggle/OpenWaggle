import { describe, expect, it } from 'vitest'
import { BASE, HEAD, pathOf, reply, TARGET } from './source-fake-server'
import { checkRuns, files, mergeChecks, pull, sourceDriver } from './source-replies'

/*
 * Reads keyed by a request's number (#702 PR 5, review 2): only `readPull`, the lists and the
 * branch lookup left out a request screening holds, so its commits, files, patch, activity and
 * file contents were read by number. Each now asks the driver's memory of the request first.
 */

const PULL = '/repos/acme/app/pulls/7'

describe('TanStack Source reads of a held request', () => {
  // source-driver-commits.ts:48, source-driver-files.ts:72,122 and source-driver-activity.ts:176
  // went to `/pulls/{n}/…` with no look at the pull.
  it('reads none of its commits, files, patch, contents or activity, and asks Source once', async () => {
    const { driver, requests } = sourceDriver([reply(pull({ moderation: 'quarantined' }))])

    const reads = [
      await driver.commits?.(TARGET, null),
      await driver.diffFiles?.(TARGET, null),
      await driver.filePatch?.(TARGET, { path: 'src/thing.ts' }),
      await driver.fileContents?.(TARGET, { path: 'src/thing.ts' }),
      await driver.activity?.(TARGET),
    ]

    for (const read of reads) {
      expect(read).toMatchObject({ ok: false, code: 'not-found' })
      expect(read?.ok === false && read.message).toContain('holds pull request #7')
    }
    expect(requests.map(pathOf)).toEqual([PULL])
  })

  it('reads the sections after a detail with no further read of the pull', async () => {
    const { driver, requests } = sourceDriver([
      reply(pull()),
      reply(checkRuns()),
      reply(mergeChecks()),
      reply(files()),
      reply({ timeline: [], next: null }),
      reply([]),
      reply(files()),
      reply({ available: true, commitsTruncated: false, commits: [] }),
      reply({ baseSha: BASE, headSha: HEAD, available: true, truncated: false, patch: '' }),
    ])

    await driver.detail(TARGET)
    await driver.activity?.(TARGET)
    await driver.diffFiles?.(TARGET, null)
    await driver.commits?.(TARGET, null)
    await driver.filePatch?.(TARGET, { path: 'src/thing.ts' })

    expect(requests.map(pathOf).filter((path) => path === PULL)).toHaveLength(1)
    expect(requests).toHaveLength(9)
  })

  it('shares one read of the pull among sections that start together', async () => {
    const { driver, requests } = sourceDriver([
      reply(pull()),
      reply(files()),
      reply({ available: true, commitsTruncated: false, commits: [] }),
    ])

    const [diffFiles, commits] = await Promise.all([
      driver.diffFiles?.(TARGET, null),
      driver.commits?.(TARGET, null),
    ])

    expect(diffFiles).toMatchObject({ ok: true })
    expect(commits).toMatchObject({ ok: true })
    expect(requests.map(pathOf).filter((path) => path === PULL)).toHaveLength(1)
  })
})
