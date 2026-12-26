import { describe, expect, it } from 'vitest'
import {
  fakeGithub,
  json,
  type FakeReply,
  TOKEN,
} from '../../github-api/__tests__/github-api-fake-server'
import { createGithubChangeRequestDriver } from '../github-change-request-driver'
import { createGithubCompares } from '../github-driver-compares'
import type { GithubCredential } from '../github-driver-context'
import { HEAD, TARGET } from './github-driver-fixtures'

/*
 * A diff at a commit reads one comparison (#743, the detail Worker's finding):
 * github-driver-files-at-commit.ts read the pull request and the whole compare again for every
 * patch, two requests per file shown.
 */

const BASE = 'b'.repeat(40)
const FILES = ['a.ts', 'b.ts', 'c.ts'].map((filename) => ({
  filename,
  status: 'modified',
  additions: 1,
  deletions: 0,
  patch: `@@ ${filename}`,
}))
const pull: FakeReply = () => json({ base: { sha: BASE } })
const compare: FakeReply = () => json({ files: FILES })

function driverOver(replies: FakeReply[], account = 'octo') {
  const clock = { now: 0 }
  const { client, requests } = fakeGithub(replies)
  const compares = createGithubCompares(() => clock.now)
  const driverAs = (login: string | null, source: GithubCredential['source'] = 'cli') =>
    createGithubChangeRequestDriver({
      client,
      compares,
      credentialFor: async () => ({ ok: true, token: TOKEN, account: login, source }),
    })
  return { driver: driverAs(account), driverAs, requests, clock }
}

function paths(requests: ReturnType<typeof driverOver>['requests']) {
  return requests.map((request) => new URL(request.url).pathname)
}

const AT_HEAD = { headCommit: HEAD }

describe('a diff at a commit', () => {
  it('reads the pull request and the compare once for the list and every patch', async () => {
    const { driver, requests } = driverOver([pull, compare])

    const { diffFilesAtCommit, filePatchAtCommit } = driver
    if (diffFilesAtCommit === undefined || filePatchAtCommit === undefined) {
      throw new Error('The GitHub driver reads no diff at a commit.')
    }
    await diffFilesAtCommit(TARGET, { ...AT_HEAD, cursor: null })
    const patches = await Promise.all(
      ['a.ts', 'b.ts', 'c.ts'].map((path) => filePatchAtCommit(TARGET, { ...AT_HEAD, path })),
    )

    expect(paths(requests)).toEqual([
      '/repos/acme/app/pulls/7',
      `/repos/acme/app/compare/${BASE}...${HEAD}`,
    ])
    expect(patches.map((patch) => (patch.ok ? patch.value.patch : null))).toEqual([
      '@@ a.ts',
      '@@ b.ts',
      '@@ c.ts',
    ])
  })

  it('reads the base again after a minute, and keeps the comparison of two commits', async () => {
    const { driver, requests, clock } = driverOver([pull, compare, pull])

    await driver.filePatchAtCommit?.(TARGET, { ...AT_HEAD, path: 'a.ts' })
    clock.now = 60_001
    await driver.filePatchAtCommit?.(TARGET, { ...AT_HEAD, path: 'b.ts' })

    expect(paths(requests)).toEqual([
      '/repos/acme/app/pulls/7',
      `/repos/acme/app/compare/${BASE}...${HEAD}`,
      '/repos/acme/app/pulls/7',
    ])
  })

  it("keeps one account's answer from another, and keeps no failure", async () => {
    const failed: FakeReply = () => json({ message: 'boom' }, { status: 500 })
    const { driver, driverAs, requests } = driverOver([pull, failed, pull, compare, pull, compare])

    const first = await driver.filePatchAtCommit?.(TARGET, { ...AT_HEAD, path: 'a.ts' })
    const again = await driver.filePatchAtCommit?.(TARGET, { ...AT_HEAD, path: 'a.ts' })
    const other = await driverAs('hubot').filePatchAtCommit?.(TARGET, { ...AT_HEAD, path: 'a.ts' })

    expect([first?.ok, again?.ok, other?.ok]).toEqual([false, true, true])
    expect(requests).toHaveLength(6)
  })

  // github-driver-files-at-commit.ts keyed by `account ?? source`, so a saved token with no known
  // login shared the comparison of a gh account whose login is "settings".
  it("keeps one credential source's answer from another's", async () => {
    const { driverAs, requests } = driverOver([pull, compare, pull, compare])

    await driverAs('settings', 'cli').filePatchAtCommit?.(TARGET, { ...AT_HEAD, path: 'a.ts' })
    await driverAs(null, 'settings').filePatchAtCommit?.(TARGET, { ...AT_HEAD, path: 'a.ts' })

    expect(requests).toHaveLength(4)
  })
})

describe("a driver's comparisons", () => {
  it('keeps at most eight, dropping the one used longest ago', async () => {
    const compares = createGithubCompares(() => 0)
    let reads = 0
    const read = async () => {
      reads += 1
      return { ok: true as const, value: [] }
    }
    const key = (head: string) => ({
      source: 'cli',
      account: 'octo',
      host: 'github.com',
      owner: 'acme',
      repository: 'app',
      base: BASE,
      head: head.repeat(40),
    })
    for (const head of ['0', '1', '2', '3', '4', '5', '6', '7']) {
      await compares.files(key(head), read)
    }
    await compares.files(key('0'), read)
    await compares.files(key('8'), read)
    await compares.files(key('0'), read)
    await compares.files(key('1'), read)

    expect(reads).toBe(10)
  })
})
