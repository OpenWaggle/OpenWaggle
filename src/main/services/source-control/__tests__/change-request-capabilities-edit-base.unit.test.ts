import { describe, expect, it, vi } from 'vitest'
import { GITHUB_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/github-driver/github-change-request-driver'
import { GITLAB_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/gitlab-driver/gitlab-change-request-driver'
import { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/tanstack-source-driver/tanstack-source-change-request-driver'
import { effectiveCapabilities } from '../change-request-service-registry'
import { fakeDriver, ok } from './change-request-service-fixtures'

describe('the base branch of an edit', () => {
  it('is offered only by a driver that can edit a request', () => {
    const update = vi.fn(async () => ok(null))
    const editing = fakeDriver({ update }, { edit: true, editBase: true })
    const withoutUpdate = fakeDriver({}, { edit: true, editBase: true })

    expect(effectiveCapabilities(editing).editBase).toBe(true)
    expect(effectiveCapabilities(withoutUpdate).editBase).toBe(false)
  })

  it('is off for TanStack Source, whose API moves no request to another base', () => {
    expect(GITHUB_CHANGE_REQUEST_CAPABILITIES.editBase).toBe(true)
    expect(GITLAB_CHANGE_REQUEST_CAPABILITIES.editBase).toBe(true)
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES).toMatchObject({
      edit: true,
      editBase: false,
    })
  })
})
