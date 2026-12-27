import { describe, expect, it } from 'vitest'
import {
  data,
  detailRow,
  githubDriver,
  graphqlBody,
  TARGET,
} from '../github-driver/__tests__/github-driver-fixtures'
import { pullDetail } from '../tanstack-source-driver/source-driver-pull'
import type { SourcePull } from '../tanstack-source-driver/source-driver-schemas'

/*
 * `headOwner`: whose fork a cross-repository head is in, so the window can name it. GitHub reads
 * `headRepositoryOwner`; TanStack Source names the head's repository `owner/repo`. A head in the
 * request's own repository has none.
 */

async function githubDetail(overrides: object) {
  const { driver, requests } = githubDriver([
    data({ repository: { pullRequest: detailRow(overrides) } }),
  ])
  const outcome = await driver.detail(TARGET)
  return { outcome, query: graphqlBody(requests[0]).query }
}

const SOURCE_REPOSITORY = {
  provider: 'tanstack-source',
  host: 'source.example.com',
  owner: 'acme',
  repository: 'app',
} as const

function sourceDetail(headRepo: string | null) {
  const pull: SourcePull = {
    number: 7,
    title: 'Fix',
    state: 'open',
    draft: false,
    author: 'octo',
    labels: [],
    base: 'main',
    head: 'fix',
    headSha: 'abc1234',
    createdAt: 0,
    body: null,
    headRepo,
  }
  return pullDetail(SOURCE_REPOSITORY, { pull, checks: [], mergeChecks: null, files: null })
}

describe('the owner of a cross-repository head', () => {
  it("names a GitHub fork's owner, read from headRepositoryOwner", async () => {
    const { outcome, query } = await githubDetail({
      isCrossRepository: true,
      headRepositoryOwner: { login: 'forker' },
    })

    expect(query).toContain('headRepositoryOwner { login }')
    expect(outcome).toMatchObject({
      ok: true,
      value: { crossRepository: true, headOwner: 'forker' },
    })
  })

  it('names no owner for a GitHub head in the same repository', async () => {
    const { outcome } = await githubDetail({
      isCrossRepository: false,
      headRepositoryOwner: { login: 'acme' },
    })

    expect(outcome.ok && outcome.value).toMatchObject({ crossRepository: false })
    expect(outcome.ok && outcome.value).not.toHaveProperty('headOwner')
  })

  it("names a TanStack Source fork's owner from its owner/repo", () => {
    expect(sourceDetail('forker/app')).toMatchObject({
      crossRepository: true,
      headOwner: 'forker',
    })
  })

  it('names no owner for a TanStack Source head in the same repository', () => {
    const detail = sourceDetail('acme/app')

    expect(detail.crossRepository).toBe(false)
    expect(detail).not.toHaveProperty('headOwner')
  })
})
