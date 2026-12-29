import { WorkingPath } from '@shared/types/brand'
import type {
  ChangeRequestActivity,
  ChangeRequestReviewThread,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { askInspectorFocus, useInspectorFocusStore } from '../../model/inspector-focus'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import { answerReads, pageDetail, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

/*
 * The sidebar card's failed check and comment count ask the inspector to open at a place
 * (issue 702, story 12). Before, the inspector always opened on the tab chosen last, Overview
 * at first (`tabs.get(tabKey) ?? 'overview'` in ChangeRequestPanel.tsx), with no log open.
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const SESSION = 'session-a'

function check(id: string, name: string, status: ChangeRequestCheck['status']) {
  const value: ChangeRequestCheck = { id, name, status, url: null }
  return value
}

function thread(id: string, path: string, resolved: boolean) {
  const value: ChangeRequestReviewThread = {
    id,
    path,
    line: 1,
    side: 'right',
    resolved,
    outdated: false,
    comments: [
      {
        id: `${id}-c`,
        kind: 'review-comment',
        author: { login: 'mona' },
        body: `About ${path}`,
        createdAt: '2026-12-22T10:00:00Z',
        editedAt: null,
        url: null,
      },
    ],
  }
  return value
}

const ACTIVITY: ChangeRequestActivity = {
  conversation: [],
  reviewThreads: [thread('t1', 'src/settled.ts', true), thread('t2', 'src/open.ts', false)],
  timeline: [],
  truncated: false,
}

function renderPanel() {
  return renderWithQueryClient(
    <ChangeRequestPanel
      sessionId={SESSION}
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={REQUEST_URL}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />,
  )
}

beforeEach(() => {
  resetInspectorApi()
  useInspectorFocusStore.setState({ request: null })
  answerReads({
    detail: pageDetail({ checks: true, activity: true, checkLogs: true }),
    checks: {
      ok: true,
      value: {
        headCommit: 'abcdef1234567890',
        state: 'failing',
        checks: [check('c-unit', 'unit', 'passed'), check('c-lint', 'lint', 'failed')],
      },
    },
    checkLog: {
      ok: true,
      value: {
        checkId: 'c-lint',
        name: 'lint',
        url: null,
        log: 'lint failed here',
        truncated: false,
        detail: null,
      },
    },
    conversation: { ok: true, value: ACTIVITY },
  })
})

describe('the inspector opens where it was asked', () => {
  it("opens the Checks tab with the check's log and focus on its Log button", async () => {
    askInspectorFocus({
      sessionId: SESSION,
      url: REQUEST_URL,
      target: { kind: 'check-log', checkName: 'lint' },
    })
    renderPanel()

    const toggle = await screen.findByRole('button', { name: 'Log of lint' })
    await waitFor(() => expect(toggle).toHaveFocus())
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('tab', { name: /Checks/ })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('lint failed here')).toBeInTheDocument()
    expect(useInspectorFocusStore.getState().request).toBeNull()
  })

  it('opens the Conversation tab with focus on the first unresolved thread', async () => {
    askInspectorFocus({
      sessionId: SESSION,
      url: REQUEST_URL,
      target: { kind: 'unresolved-thread' },
    })
    renderPanel()

    const open = await screen.findByRole('button', { name: /src\/open\.ts/ })
    await waitFor(() => expect(open).toHaveFocus())
    expect(screen.getByRole('tab', { name: /Conversation/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(useInspectorFocusStore.getState().request).toBeNull()
  })

  it('leaves a request for another Session alone', async () => {
    const request = {
      sessionId: 'session-b',
      url: REQUEST_URL,
      target: { kind: 'unresolved-thread' },
    } as const
    askInspectorFocus(request)
    renderPanel()

    expect(await screen.findByRole('tab', { name: 'Overview' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(useInspectorFocusStore.getState().request).toBe(request)
  })
})
