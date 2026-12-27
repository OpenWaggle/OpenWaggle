import { describe, expect, it } from 'vitest'
import { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from '../tanstack-source-change-request-driver'
import { BASE, HEAD, pathOf, refusal, reply, TARGET } from './source-fake-server'
import { files, sourceDriver, VISIBLE } from './source-replies'

/* The patch is cut down from a live `GET /pulls/{n}/diff`. */

const PATCH = [
  'diff --git a/src/thing.ts b/src/thing.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/thing.ts',
  '@@ -0,0 +1,2 @@',
  '+export const thing = 1',
  '+export const other = 2',
  'diff --git a/src/old-name.ts b/src/new-name.ts',
  'similarity index 90%',
  'rename from src/old-name.ts',
  'rename to src/new-name.ts',
  '--- a/src/old-name.ts',
  '+++ b/src/new-name.ts',
  '@@ -1 +1 @@',
  '-old',
  '+new',
  'diff --git a/logo.png b/logo.png',
  'Binary files a/logo.png and b/logo.png differ',
  '',
].join('\n')

function diff(overrides: object = {}) {
  return {
    baseSha: BASE,
    headSha: HEAD,
    mergeBaseSha: BASE,
    available: true,
    unavailable: null,
    tooLarge: null,
    truncated: false,
    patch: PATCH,
    ...overrides,
  }
}

describe('TanStack Source code reads', () => {
  it('lists changed files with renames, 100 a page', async () => {
    const many = Array.from({ length: 150 }, (_, index) => ({
      path: `f${index}.ts`,
      status: 'modified',
      additions: 1,
      deletions: 0,
    }))
    const { driver } = sourceDriver([
      VISIBLE,
      reply(files()),
      reply(files({ files: many })),
      reply(files({ files: many })),
    ])

    expect(await driver.diffFiles?.(TARGET, null)).toEqual({
      ok: true,
      account: 'mona',
      value: {
        files: [
          {
            path: 'src/thing.ts',
            previousPath: null,
            change: 'added',
            additions: 10,
            deletions: 0,
          },
          {
            path: 'src/new-name.ts',
            previousPath: 'src/old-name.ts',
            change: 'renamed',
            additions: 1,
            deletions: 1,
          },
        ],
        nextCursor: null,
      },
    })
    const first = await driver.diffFiles?.(TARGET, null)
    expect(first?.ok && [first.value.files.length, first.value.nextCursor]).toEqual([100, '1'])
    const second = await driver.diffFiles?.(TARGET, '1')
    expect(second?.ok && [second.value.files.length, second.value.nextCursor]).toEqual([50, null])
  })

  it('says why the diff is missing when Source has none', async () => {
    const { driver } = sourceDriver([
      VISIBLE,
      reply(files({ available: false, unavailable: 'The base is gone', files: null })),
    ])

    expect(await driver.diffFiles?.(TARGET, null)).toMatchObject({
      ok: false,
      code: 'unknown',
      message: expect.stringContaining('The base is gone'),
    })
  })

  it("answers one file's hunks from the whole patch", async () => {
    const { driver, requests } = sourceDriver([
      VISIBLE,
      reply(diff()),
      reply(diff()),
      reply(diff()),
    ])

    expect(await driver.filePatch?.(TARGET, { path: 'src/new-name.ts' })).toMatchObject({
      ok: true,
      value: { path: 'src/new-name.ts', patch: '@@ -1 +1 @@\n-old\n+new', truncated: false },
    })
    expect(await driver.filePatch?.(TARGET, { path: 'logo.png' })).toMatchObject({
      ok: true,
      value: { patch: '', truncated: true },
    })
    expect(await driver.filePatch?.(TARGET, { path: 'missing.ts' })).toMatchObject({
      ok: false,
      code: 'not-found',
    })
    expect(pathOf(requests[1])).toBe('/repos/acme/app/pulls/7/diff')
  })

  it('says a file past a cut patch is not shown, rather than not changed', async () => {
    const { driver } = sourceDriver([VISIBLE, reply(diff({ truncated: true }))])

    expect(await driver.filePatch?.(TARGET, { path: 'later.ts' })).toMatchObject({
      ok: false,
      code: 'unknown',
    })
  })

  it('reads both sides of a renamed file at the merge base and the head', async () => {
    const { driver, requests } = sourceDriver([
      VISIBLE,
      reply(files()),
      reply({
        ref: BASE,
        path: 'src/old-name.ts',
        binary: false,
        truncated: false,
        content: 'old\n',
      }),
      reply({
        ref: HEAD,
        path: 'src/new-name.ts',
        binary: false,
        truncated: false,
        content: 'new\n',
      }),
    ])

    expect(
      await driver.fileContents?.(TARGET, {
        path: 'src/new-name.ts',
        previousPath: 'src/old-name.ts',
      }),
    ).toMatchObject({
      ok: true,
      value: { oldContents: 'old\n', newContents: 'new\n', previousPath: 'src/old-name.ts' },
    })
    expect(requests.slice(2).map(pathOf)).toEqual([
      `/repos/acme/app/contents/src/old-name.ts?ref=${BASE}`,
      `/repos/acme/app/contents/src/new-name.ts?ref=${HEAD}`,
    ])
  })

  // source-driver-files.ts returned `content` as it came, so a base64 reply showed as base64.
  it('decodes a side Source marks as base64, and keeps plain text as it is', async () => {
    const { driver } = sourceDriver([
      VISIBLE,
      reply(files()),
      reply({ binary: false, truncated: false, content: 'plain é\n' }),
      reply({
        binary: false,
        truncated: false,
        encoding: 'base64',
        content: `${Buffer.from('décodé\n').toString('base64')}\n`,
      }),
    ])

    expect(await driver.fileContents?.(TARGET, { path: 'src/thing.ts' })).toMatchObject({
      ok: true,
      value: { oldContents: 'plain é\n', newContents: 'décodé\n' },
    })
  })

  it('answers null for a side where the file does not exist, and refuses a binary one', async () => {
    const { driver } = sourceDriver([
      VISIBLE,
      reply(files()),
      refusal(404, 'No directory src/thing.ts at main'),
      reply({ binary: false, truncated: false, content: 'x' }),
      reply(files()),
      reply({ binary: true, truncated: false, content: null }),
    ])

    expect(await driver.fileContents?.(TARGET, { path: 'src/thing.ts' })).toMatchObject({
      ok: true,
      value: { oldContents: null, newContents: 'x' },
    })
    expect(await driver.fileContents?.(TARGET, { path: 'logo.png' })).toMatchObject({
      ok: false,
      code: 'unknown',
    })
  })

  it('refuses a path with a .. part before sending anything', async () => {
    const { driver, requests } = sourceDriver([])

    expect(await driver.fileContents?.(TARGET, { path: '../secret' })).toMatchObject({
      ok: false,
      code: 'rejected',
    })
    expect(requests).toHaveLength(0)
  })

  it('reads the commits oldest first, with no count past Source’s 250', async () => {
    const commit = (sha: string, timestamp: number) => ({
      sha,
      title: `Commit ${sha}`,
      message: `Commit ${sha}\n`,
      author: { name: 'Mona Lisa', email: 'mona@example.com', timestamp, tz: '+0100' },
      parents: [],
    })
    const { driver } = sourceDriver([
      VISIBLE,
      reply({
        baseSha: BASE,
        headSha: HEAD,
        available: true,
        commitsTruncated: true,
        commits: [commit('c1', 1_800_000_000), commit('c2', 1_800_000_060)],
      }),
    ])

    expect(await driver.commits?.(TARGET, null)).toMatchObject({
      ok: true,
      value: {
        commits: [
          {
            oid: 'c1',
            headline: 'Commit c1',
            authorName: 'Mona Lisa',
            author: null,
            authoredAt: new Date(1_800_000_000_000).toISOString(),
            checksState: 'unknown',
          },
          { oid: 'c2' },
        ],
        nextCursor: null,
        totalCount: null,
      },
    })
  })

  it('declares no diff at a commit and no images, and offers neither method', () => {
    const { driver } = sourceDriver([])

    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.diffAtCommit).toBe(false)
    expect(driver.diffFilesAtCommit).toBeUndefined()
    expect(driver.filePatchAtCommit).toBeUndefined()
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.images).toBe(false)
    expect(driver.image).toBeUndefined()
  })
})
