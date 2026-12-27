import { WorkingPath } from '@shared/types/brand'
import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type { VcsChangeRequestDetails } from '@shared/types/git'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import {
  answerReads,
  inspectorApi,
  panelSnapshot,
  REQUEST_URL,
  requestDetails,
  resetInspectorApi,
} from './inspector-fixtures'

/*
 * The Overview's verdict takes required checks from the checks read and Merge from the panel read.
 * They refresh apart, so each must follow when the other learns something new.
 */

type HostListener = (event: { readonly payload: SessionHostEventPayload }) => void

const hostListeners = vi.hoisted(() => new Set<HostListener>())

vi.mock('@/shared/lib/ipc', async () => ({
  api: {
    ...(await import('./inspector-fixtures')).inspectorApi,
    onSessionHostEvent: (listener: HostListener) => {
      hostListeners.add(listener)
      return () => hostListeners.delete(listener)
    },
  },
}))

function checksOf(status: 'pending' | 'passed') {
  const checks: ChangeRequestChecks = {
    headCommit: 'abcdef1234567890',
    state: status === 'pending' ? 'pending' : 'passing',
    checks: [{ id: 'unit', name: 'Unit', status, url: null, required: true }],
  }
  return checks
}

function panelWith(overrides: Partial<VcsChangeRequestDetails>) {
  return panelSnapshot(requestDetails(overrides))
}

const RUNNING = panelWith({
  merge: { allowed: false, reason: 'Required checks are still running.', methods: ['merge'] },
})

function renderPanel(requestUrl = REQUEST_URL) {
  return renderWithQueryClient(
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={requestUrl}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />,
  )
}

const merge = () => screen.getByRole('button', { name: 'Merge' })

beforeEach(() => {
  hostListeners.clear()
  resetInspectorApi()
})

describe('the merge verdict and Merge', () => {
  it('follow checks that finished after the panel was read', async () => {
    inspectorApi.getChangeRequestPanel.mockResolvedValue(RUNNING)
    answerReads({ checks: { ok: true, value: checksOf('pending') } })
    const { client } = renderPanel()
    await screen.findByText('The required check “Unit” is still running.')
    expect(merge()).toBeDisabled()

    // The checks read alone refreshes (a tab, the window's focus); the host now allows a merge.
    inspectorApi.getChangeRequestPanel.mockResolvedValue(panelSnapshot())
    answerReads({ checks: { ok: true, value: checksOf('passed') } })
    await act(() => client.invalidateQueries({ queryKey: ['changeRequestReads'] }))

    await screen.findByText('Nothing blocks a merge.')
    expect(merge()).toBeEnabled()
  })

  it('follow the panel the Host says changed', async () => {
    answerReads({ checks: { ok: true, value: checksOf('passed') } })
    renderPanel()
    await screen.findByText('Nothing blocks a merge.')
    expect(merge()).toBeEnabled()

    inspectorApi.getChangeRequestPanel.mockResolvedValue(
      panelWith({
        mergeability: 'conflicting',
        // GitHub names its methods for a merge it refuses, so Merge stays, dimmed.
        merge: {
          allowed: false,
          reason: 'Resolve merge conflicts before merging.',
          methods: ['merge'],
        },
      }),
    )
    for (const listener of hostListeners) {
      listener({ payload: { kind: 'session-change-requests-changed', sessionId: 'session-a' } })
    }

    await screen.findByText('It has conflicts with main. Resolve them before merging.')
    expect(merge()).toBeDisabled()
  })

  it('follow a merge made elsewhere while the inspector is open', async () => {
    answerReads({ checks: { ok: true, value: checksOf('passed') } })
    renderPanel()
    await screen.findByText('Nothing blocks a merge.')
    expect(merge()).toBeEnabled()

    // The agent merged it with its tool: the Host says the Session's links changed.
    inspectorApi.getChangeRequestPanel.mockResolvedValue(
      panelWith({
        state: 'merged',
        merge: { allowed: false, reason: 'Only an open pull request can be merged.', methods: [] },
      }),
    )
    for (const listener of hostListeners) {
      listener({ payload: { kind: 'session-change-requests-changed', sessionId: 'session-a' } })
    }

    await screen.findByText('This pull request is merged.')
    expect(screen.queryByText('Nothing blocks a merge.')).toBeNull()
    // A merged request has no merge to make.
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
    expect(screen.queryByLabelText('Merge method')).toBeNull()
  })
})

describe('reads after a merge and a refresh', () => {
  it('reads the panel again after a refused merge', async () => {
    inspectorApi.mergeChangeRequest.mockResolvedValue({
      ok: false,
      code: 'conflict',
      message: 'The pull request changed since you last read it.',
    })
    renderPanel()
    await screen.findByText('Nothing blocks a merge.')
    expect(inspectorApi.getChangeRequestPanel).toHaveBeenCalledOnce()

    fireEvent.click(merge())

    await screen.findByText('The pull request changed since you last read it.')
    await waitFor(() => expect(inspectorApi.getChangeRequestPanel).toHaveBeenCalledTimes(2))
  })

  it('reads the checks again at the address the Host gave, not the one the route holds', async () => {
    renderPanel(`${REQUEST_URL}/files`)
    await screen.findByText('Nothing blocks a merge.')
    const checksReads = () =>
      inspectorApi.readChangeRequest.mock.calls.filter(
        ([target, section]) =>
          section === 'checks' && JSON.stringify(target) === JSON.stringify({ url: REQUEST_URL }),
      ).length
    const before = checksReads()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh change request' }))

    await waitFor(() => expect(checksReads()).toBe(before + 1))
  })
})
