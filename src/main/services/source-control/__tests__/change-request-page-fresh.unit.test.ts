import { describe, expect, it, vi } from 'vitest'
import {
  listChangeRequestsFromWindow,
  readChangeRequestFromWindow,
  readReviewFigureFromWindow,
} from '../change-request-page-api'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'

/* The page's Refresh: `{ fresh: true }` reads past the service's cache (ADR 0108). */

const TARGET = { url: 'https://github.com/acme/app/pull/7' }
const CACHED_MS = 60_000
const QUERY = { view: 'review-requested', state: 'open', filters: {} }

function cachedBackend() {
  const driver = fakeDriver(
    {
      diffFiles: vi.fn(async () => ok({ files: [], nextCursor: null })),
      filePatch: vi.fn(async () => ok({ path: 'a.ts', patch: '', truncated: false })),
      listInvolvingViewer: vi.fn(async () =>
        ok({ items: [row(7, REPOSITORY)], nextCursor: null, totalCount: 1 }),
      ),
    },
    { listStates: ['open'], hostWideList: true, diff: true },
  )
  return { driver, ...pageBackend([driver], { ttlMs: CACHED_MS }) }
}

describe("the Pull requests page's fresh reads", () => {
  it("drops the request's cached sections, so each is read again", async () => {
    const { driver, backend } = cachedBackend()
    const files = { section: 'files', cursor: null }

    await readChangeRequestFromWindow(TARGET, 'detail', backend)
    await readChangeRequestFromWindow(TARGET, files, backend)
    await readChangeRequestFromWindow(TARGET, 'detail', backend)
    expect(driver.detail).toHaveBeenCalledTimes(1)

    const fresh = await readChangeRequestFromWindow(TARGET, 'detail', backend, { fresh: true })
    await readChangeRequestFromWindow(TARGET, files, backend)

    expect(fresh).toMatchObject({ ok: true, value: { section: 'detail', outcome: { ok: true } } })
    expect(driver.detail).toHaveBeenCalledTimes(2)
    expect(driver.diffFiles).toHaveBeenCalledTimes(2)
  })

  it("drops a host's cached lists for the list and the figure", async () => {
    const { driver, backend } = cachedBackend()

    await listChangeRequestsFromWindow(QUERY, backend)
    await listChangeRequestsFromWindow(QUERY, backend)
    await readReviewFigureFromWindow(backend)
    expect(driver.listInvolvingViewer).toHaveBeenCalledTimes(2)

    await listChangeRequestsFromWindow(QUERY, backend, { fresh: true })
    const figure = await readReviewFigureFromWindow(backend, { fresh: true })

    expect(driver.listInvolvingViewer).toHaveBeenCalledTimes(4)
    expect(figure).toMatchObject({ ok: true, value: { count: 1 } })
  })

  it.each([{ fresh: false }, { fresh: 'yes' }, 'fresh'])(
    'refuses read options %j and reads nothing',
    async (options) => {
      const { driver, backend } = cachedBackend()

      const read = await readChangeRequestFromWindow(TARGET, 'detail', backend, options)
      const list = await listChangeRequestsFromWindow(QUERY, backend, options)

      expect(read).toMatchObject({ ok: false })
      expect(list).toMatchObject({ ok: false })
      expect(driver.detail).not.toHaveBeenCalled()
      expect(driver.listInvolvingViewer).not.toHaveBeenCalled()
    },
  )
})
