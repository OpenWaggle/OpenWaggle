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
})
