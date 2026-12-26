import { describe, expect, it, vi } from 'vitest'
import { readReviewFigure } from '../change-request-page-figure'
import { listChangeRequestsForWindow } from '../change-request-page-list'
import { pageBackend } from './change-request-page-fixtures'

/*
 * No connected host reads nothing (ADR 0108, #743): change-request-page-figure.ts and
 * change-request-page-list.ts opened the service, which loads the drivers, with no host to ask.
 */

describe('the Pull requests page with no connected host', () => {
  it('answers an empty figure and list without opening the service', async () => {
    const { backend } = pageBackend([], { hosts: [] })
    const service = vi.fn(backend.service)
    const unconnected = { ...backend, service }

    const figure = await readReviewFigure(unconnected)
    const list = await listChangeRequestsForWindow(
      { view: 'review-requested', state: 'open', filters: {} },
      unconnected,
    )

    expect(figure).toEqual({ count: 0, capped: false, hosts: [] })
    expect(list).toEqual({ hosts: [] })
    expect(service).not.toHaveBeenCalled()
  })

  // change-request-page-list.ts and change-request-page-figure.ts let a failed host list reject.
  it('answers empty when the host list cannot be read, as it does for the projects', async () => {
    const { backend } = pageBackend([])
    const failing = { ...backend, hosts: () => Promise.reject(new Error('Settings are locked.')) }

    await expect(readReviewFigure(failing)).resolves.toEqual({ count: 0, capped: false, hosts: [] })
    await expect(
      listChangeRequestsForWindow(
        { view: 'review-requested', state: 'open', filters: {} },
        failing,
      ),
    ).resolves.toEqual({ hosts: [] })
  })
})
