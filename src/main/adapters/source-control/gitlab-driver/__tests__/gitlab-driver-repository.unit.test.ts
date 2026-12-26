import { describe, expect, it } from 'vitest'
import { capabilityGaps } from '../../../../services/source-control/change-request-service-registry'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  fakeGlab,
  type GlabReply,
  HOST,
  REPOSITORY,
  summaryNode,
  variablesOf,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const TARGET = { repository: REPOSITORY }

function candidate(iid: string, sourceProjectId: number, sourceProject: string) {
  return summaryNode({ iid, sourceProjectId, sourceProject: { fullPath: sourceProject } })
}

function branchData(open: unknown[], latest: unknown[]) {
  return data({
    project: { id: 'gid://gitlab/Project/11', open: { nodes: open }, latest: { nodes: latest } },
  })
}

describe('GitLab project reads', () => {
  it('reads the default branch', async () => {
    const { driver } = gitlab([data({ project: { repository: { rootRef: 'trunk' } } })])
    expect(await driver.defaultBranch?.(TARGET)).toEqual({ ok: true, value: 'trunk' })
  })

  it('reads the project a fork came from, nested groups included', async () => {
    const { driver } = gitlab([
      data({ project: { forkedFrom: { fullPath: 'upstream/group/app' } } }),
      data({ project: { forkedFrom: null } }),
    ])
    expect(await driver.forkParent?.(TARGET)).toEqual({
      ok: true,
      value: {
        found: true,
        parent: { provider: 'gitlab', host: HOST, owner: 'upstream/group', repository: 'app' },
      },
    })
    expect(await driver.forkParent?.(TARGET)).toEqual({ ok: true, value: { found: false } })
  })

  it("finds a branch's open request in this project and leaves a fork's branch of the same name out", async () => {
    const { driver, calls } = gitlab([
      branchData([candidate('9', 55, 'someone/app'), candidate('7', 11, 'acme/platform/app')], []),
    ])
    expect(await driver.findForBranch?.(TARGET, 'feature/thing')).toMatchObject({
      ok: true,
      value: { number: 7 },
    })
    expect(variablesOf(calls[0])).toEqual({
      fullPath: 'acme/platform/app',
      branches: ['feature/thing'],
      first: 20,
    })
  })

  it('falls back on the latest request of any state, and says when there is none', async () => {
    const { driver } = gitlab([
      branchData([], [candidate('5', 11, 'acme/platform/app')]),
      branchData([], [candidate('9', 55, 'someone/app')]),
    ])
    expect(await driver.findForBranch?.(TARGET, 'feature/thing')).toMatchObject({
      ok: true,
      value: { number: 5 },
    })
    expect(await driver.findForBranch?.(TARGET, 'feature/thing')).toMatchObject({
      ok: false,
      code: 'no-change-request',
    })
  })

  it("finds the open request whose source is the fork's branch", async () => {
    const { driver } = gitlab([
      branchData([candidate('7', 11, 'acme/platform/app'), candidate('9', 55, 'Someone/App')], []),
    ])
    const found = await driver.findForForkHead?.(TARGET, {
      ref: 'feature/thing',
      owner: 'someone',
      repository: 'someone/app',
    })
    expect(found).toMatchObject({ ok: true, value: { number: 9 } })
  })
})

describe('GitLab capabilities', () => {
  it('declares exactly the methods it implements', () => {
    const { driver } = createGitlabChangeRequests({ glab: fakeGlab([]).glab })
    expect(capabilityGaps(driver)).toEqual([])
    expect(driver.checkout).toBeUndefined()
    expect(driver.needsCheckout).toBeUndefined()
    expect(driver.capabilities).toMatchObject({
      hostWideList: false,
      viewedFilesOnHost: false,
      checkout: false,
      liveEvents: false,
    })
  })
})
