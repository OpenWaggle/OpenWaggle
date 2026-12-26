import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  BASE,
  data,
  fakeGlab,
  type GlabReply,
  HEAD,
  http,
  mergeRequestData,
  ok,
  pathOf,
  PROJECT,
  TARGET,
  variablesOf,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const MR = `${PROJECT}/merge_requests/7`

function entry(path: string, overrides: object = {}) {
  return {
    old_path: path,
    new_path: path,
    new_file: false,
    renamed_file: false,
    deleted_file: false,
    diff: '@@ -1,2 +1,3 @@\n context\n-old\n+new\n+more\n',
    collapsed: false,
    too_large: false,
    ...overrides,
  }
}

describe('GitLab changed files', () => {
  it('lists a page of files with counts from their hunks, and the next page as the cursor', async () => {
    const { driver, calls } = gitlab([
      ok(
        [
          entry('src/a.ts'),
          entry('src/b.ts', { new_file: true, diff: '@@ -0,0 +1 @@\n+++plus\n' }),
          entry('src/c.ts', { old_path: 'src/old.ts', renamed_file: true, diff: '' }),
          entry('src/d.ts', { deleted_file: true, diff: '@@ -1 +0,0 @@\n-gone\n' }),
        ],
        { 'X-Next-Page': '3' },
      ),
    ])
    expect(await driver.diffFiles?.(TARGET, '2')).toEqual({
      ok: true,
      value: {
        files: [
          { path: 'src/a.ts', previousPath: null, change: 'modified', additions: 2, deletions: 1 },
          { path: 'src/b.ts', previousPath: null, change: 'added', additions: 1, deletions: 0 },
          {
            path: 'src/c.ts',
            previousPath: 'src/old.ts',
            change: 'renamed',
            additions: 0,
            deletions: 0,
          },
          { path: 'src/d.ts', previousPath: null, change: 'deleted', additions: 0, deletions: 1 },
        ],
        nextCursor: '3',
      },
    })
    expect(pathOf(calls[0])).toBe(`${MR}/diffs?page=2&per_page=100`)
  })

  it("reads GitLab's own counts when a page holds a diff it withheld", async () => {
    const { driver, calls } = gitlab([
      ok([entry('big.json', { diff: '', too_large: true })]),
      mergeRequestData({ diffStats: [{ path: 'big.json', additions: 5000, deletions: 3 }] }),
    ])
    expect(await driver.diffFiles?.(TARGET, null)).toMatchObject({
      ok: true,
      value: { files: [{ path: 'big.json', additions: 5000, deletions: 3 }], nextCursor: null },
    })
    expect(calls).toHaveLength(2)
  })

  it('refuses a cursor it did not give out, and names a missing request', async () => {
    const { driver } = gitlab([http(404, { message: '404 Not found' })])
    expect(await driver.diffFiles?.(TARGET, 'abc')).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
    expect(await driver.diffFiles?.(TARGET, null)).toMatchObject({
      ok: false,
      code: 'no-change-request',
    })
  })

  it("walks the pages to one file's patch, by its new or its previous path", async () => {
    const { driver, calls } = gitlab([
      ok([entry('src/a.ts')], { 'X-Next-Page': '2' }),
      ok([entry('src/new.ts', { old_path: 'src/old.ts', renamed_file: true })]),
      ok([entry('big.json', { diff: '', too_large: true })]),
    ])
    expect(
      await driver.filePatch?.(TARGET, { path: 'src/x.ts', previousPath: 'src/old.ts' }),
    ).toEqual({
      ok: true,
      value: { path: 'src/new.ts', patch: entry('').diff, truncated: false },
    })
    expect(calls).toHaveLength(2)
    expect(await driver.filePatch?.(TARGET, { path: 'big.json' })).toMatchObject({
      ok: true,
      value: { patch: '', truncated: true },
    })
  })

  it('says when a file is not among the changes', async () => {
    const { driver } = gitlab([ok([entry('src/a.ts')])])
    expect(await driver.filePatch?.(TARGET, { path: 'src/z.ts' })).toMatchObject({
      ok: false,
      code: 'not-found',
    })
  })

  it('reads both sides of a file at the base and the head', async () => {
    const { driver, calls } = gitlab([
      mergeRequestData({ diffRefs: { baseSha: BASE, headSha: HEAD } }),
      data({
        project: {
          repository: {
            old: { nodes: [] },
            new: { nodes: [{ path: 'src/new.ts', rawTextBlob: 'export {}\n' }] },
          },
        },
      }),
    ])
    expect(
      await driver.fileContents?.(TARGET, { path: 'src/new.ts', previousPath: 'src/old.ts' }),
    ).toEqual({
      ok: true,
      value: {
        path: 'src/new.ts',
        previousPath: 'src/old.ts',
        oldContents: null,
        newContents: 'export {}\n',
      },
    })
    expect(variablesOf(calls[1])).toEqual({
      fullPath: 'acme/platform/app',
      oldPath: 'src/old.ts',
      oldRef: BASE,
      newPath: 'src/new.ts',
      newRef: HEAD,
    })
  })

  it('refuses a side GitLab gives no text for', async () => {
    const { driver } = gitlab([
      mergeRequestData({ diffRefs: { baseSha: BASE, headSha: HEAD } }),
      data({
        project: {
          repository: {
            old: { nodes: [{ path: 'logo.png', rawTextBlob: null }] },
            new: { nodes: [] },
          },
        },
      }),
    ])
    expect(await driver.fileContents?.(TARGET, { path: 'logo.png' })).toMatchObject({
      ok: false,
      code: 'rejected',
    })
  })
})

describe('GitLab commits', () => {
  const commit = (sha: string, status: string | null) => ({
    sha,
    title: `Commit ${sha}`,
    authorName: 'Mona Lisa',
    authoredDate: '2027-01-01T10:00:00Z',
    author: { username: 'mona' },
    pipelines: { nodes: status === null ? [] : [{ status }] },
  })

  it('reads a page from the end of GitLab newest-first list and turns it around', async () => {
    const { driver, calls } = gitlab([
      mergeRequestData({
        commitCount: 120,
        commits: {
          pageInfo: { hasPreviousPage: true, startCursor: 'start-21' },
          nodes: [commit('c3', 'FAILED'), commit('c2', null), commit('c1', 'SUCCESS')],
        },
      }),
    ])
    expect(await driver.commits?.(TARGET, 'start-99')).toMatchObject({
      ok: true,
      value: {
        commits: [
          { oid: 'c1', checksState: 'passing', author: { login: 'mona' } },
          { oid: 'c2', checksState: 'none' },
          { oid: 'c3', checksState: 'failing' },
        ],
        nextCursor: 'start-21',
        totalCount: 120,
      },
    })
    expect(variablesOf(calls[0])).toEqual({
      fullPath: 'acme/platform/app',
      iid: '7',
      before: 'start-99',
    })
  })
})

describe('GitLab changes at a pinned head', () => {
  const versions = ok([
    { id: 31, head_commit_sha: 'newer' },
    { id: 30, head_commit_sha: HEAD },
  ])

  it('reads the version whose head is the pin, and pages its files', async () => {
    const files = Array.from({ length: 150 }, (_, index) => entry(`f${index}.ts`))
    const { driver, calls } = gitlab([versions, ok({ diffs: files })])
    const page = await driver.diffFilesAtCommit?.(TARGET, { headCommit: HEAD, cursor: '2' })
    expect(page).toMatchObject({ ok: true, value: { nextCursor: null } })
    expect(page?.ok ? page.value.files.map((file) => file.path).slice(0, 2) : []).toEqual([
      'f100.ts',
      'f101.ts',
    ])
    expect(calls.map(pathOf)).toEqual([`${MR}/versions?per_page=100`, `${MR}/versions/30`])
  })

  it('reads one patch at the pin', async () => {
    const { driver } = gitlab([versions, ok({ diffs: [entry('src/a.ts')] })])
    expect(
      await driver.filePatchAtCommit?.(TARGET, { path: 'src/a.ts', headCommit: HEAD }),
    ).toMatchObject({
      ok: true,
      value: { path: 'src/a.ts', truncated: false },
    })
  })

  it('answers not found for a head GitLab keeps no version of', async () => {
    const { driver } = gitlab([versions])
    expect(
      await driver.diffFilesAtCommit?.(TARGET, { headCommit: 'f00d', cursor: null }),
    ).toMatchObject({
      ok: false,
      code: 'not-found',
    })
  })

  it('leaves images off: ADR 0108 lets the Host fetch only from GitHub image hosts', () => {
    const { driver } = gitlab([])
    expect(driver.image).toBeUndefined()
    expect(driver.capabilities.images).toBe(false)
  })
})
