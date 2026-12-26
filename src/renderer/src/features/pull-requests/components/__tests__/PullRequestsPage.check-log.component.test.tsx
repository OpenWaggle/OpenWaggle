import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ChangeRequestCheckLog,
  ChangeRequestChecks,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestSectionRequest } from '@shared/types/change-request-page'
import type { ChangeRequestSectionRead } from '@shared/types/linked-change-request'
import { pageList } from '../../lib/__tests__/pull-requests.test-utils'
import { answerRequest, PAGE_DETAIL, REQUEST_URL } from './pull-requests-page.detail-fixtures'
import {
  host,
  hostApi,
  pane,
  renderPullRequestsPage,
  resetPage,
  setWidth,
} from './pull-requests-page.test-utils'

/* A check's log in the request beside the list, on a page too narrow to show both. */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const NAME = 'Typecheck & Lint'
const CHECKS: ChangeRequestChecks = {
  headCommit: PAGE_DETAIL.detail.headCommit,
  state: 'failing',
  checks: [{ id: 'c-2', name: NAME, status: 'failed', url: null, required: true }],
}
const LOG: ChangeRequestCheckLog = {
  checkId: 'c-2',
  name: NAME,
  url: null,
  log: 'Process completed with exit code 1.',
  truncated: false,
  detail: null,
}

/** The page's request, with checks and their logs, and one failed check. */
async function answerWithChecks(target: unknown, request: ChangeRequestSectionRequest) {
  let read: ChangeRequestSectionRead = await answerRequest(target, request)
  const capabilities = { ...PAGE_DETAIL.capabilities, checks: true, checkLogs: true }
  const value = { ...PAGE_DETAIL, capabilities }
  if (request === 'detail') read = { section: 'detail', outcome: { ok: true, value } }
  if (request === 'checks') read = { section: 'checks', outcome: { ok: true, value: CHECKS } }
  if (typeof request !== 'string' && request.section === 'check-log') {
    read = { section: 'check-log', outcome: { ok: true, value: LOG } }
  }
  return read
}

beforeEach(() => {
  resetPage()
  const api = hostApi()
  api.readChangeRequest.mockImplementation(answerWithChecks)
  bridge.api = api
  for (const view of ['review-requested', 'mine', 'involved']) host.lists.set(view, pageList())
})

/** The narrow page on the request's Checks tab, with the failed check's log open. */
async function openLog() {
  const user = userEvent.setup()
  setWidth(500)
  const search = `?request=${encodeURIComponent(REQUEST_URL)}&tab=checks`
  const { router } = await renderPullRequestsPage(search)
  const toggle = await screen.findByRole('button', { name: `Log of ${NAME}` }, { timeout: 5000 })
  await user.click(toggle)
  const log = await screen.findByRole('region', { name: 'Log' })
  return { user, router, toggle, log }
}

describe('a check’s log on a narrow page', () => {
  // Checked against `event.stopPropagation()` in CheckLogViewer.tsx's `closeOnEscape`.
  it('closes the log on Escape in it, and keeps the request', async () => {
    const { user, router, toggle, log } = await openLog()

    log.focus()
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('region', { name: 'Log' })).toBeNull()
    expect(toggle).toHaveFocus()
    expect(router.state.location.search).toEqual({ request: REQUEST_URL, tab: 'checks' })
    expect(pane('Request')).toBeVisible()
  })

  // Checked against `event.stopPropagation()` in CheckLogViewer.tsx's `closeOnEscape`.
  it('closes the log on Escape on its Close button, and keeps the request', async () => {
    const { user, router, toggle } = await openLog()

    screen.getByRole('button', { name: 'Close the log' }).focus()
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('region', { name: 'Log' })).toBeNull()
    expect(toggle).toHaveFocus()
    expect(router.state.location.search).toEqual({ request: REQUEST_URL, tab: 'checks' })
  })
})
