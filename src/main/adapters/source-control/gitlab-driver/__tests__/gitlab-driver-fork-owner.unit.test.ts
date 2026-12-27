import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { detailNode, fakeGlab, mergeRequestData, TARGET } from './gitlab-driver-fixtures'

/*
 * The fork a merge request comes from (#702): the detail said only `crossRepository`, so the
 * window showed a fork's request as coming from its branch alone.
 */

async function detailOf(overrides: object) {
  const fake = fakeGlab([mergeRequestData(detailNode(overrides))])
  const { driver } = createGitlabChangeRequests({ glab: fake.glab })
  const read = await driver.detail(TARGET)
  return read.ok ? read.value : null
}

describe("a GitLab merge request's head owner", () => {
  it.each([
    ['octo-dev/widgets', 'octo-dev'],
    ['group/sub/widgets', 'group/sub'],
  ])('is the namespace of a fork at %s', async (fullPath, owner) => {
    const detail = await detailOf({ sourceProjectId: 12, sourceProject: { fullPath } })

    expect(detail).toMatchObject({ crossRepository: true, headOwner: owner })
  })

  it('is absent when the head is in the request’s own project', async () => {
    const detail = await detailOf({})

    expect(detail?.crossRepository).toBe(false)
    expect(detail).not.toHaveProperty('headOwner')
  })

  it('is absent when GitLab does not show the fork', async () => {
    const detail = await detailOf({ sourceProjectId: 12, sourceProject: null })

    expect(detail?.crossRepository).toBe(true)
    expect(detail).not.toHaveProperty('headOwner')
  })
})
