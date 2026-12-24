import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import { useSidebarChangeRequestStore } from '../../state/sidebar-change-request-store'
import { LazySidebarChangeRequestReader, SessionRowChangeRequest } from '../SessionRowChangeRequest'
import { SESSION_ID, session } from './SessionListItem.two-line.test-utils'

// An update swapped the hashed renderer chunks: the change request chunk no longer loads.
vi.mock('@/features/session-summary', () => ({
  loadSessionSummaryComponents: () => Promise.reject(new Error('Failed to fetch module')),
}))

const MAIN: LinkedChangeRequestGlyph = {
  key: 'pr-10482',
  url: 'https://github.com/OpenWaggle/OpenWaggle/pull/10482',
  provider: 'github',
  number: 10482,
  title: 'Sidebar glyph',
  state: 'open',
  failedChecks: 0,
  reviewDecision: null,
  watch: null,
}

const ROW: SessionChangeRequestRow = {
  sessionId: SESSION_ID,
  main: MAIN,
  count: 1,
  workingWhileChecksRun: false,
  requests: [MAIN],
}

afterEach(() => {
  useSidebarChangeRequestStore.setState({ rows: new Map(), host: null, linked: null })
  vi.restoreAllMocks()
})

describe('the sidebar when the change request chunk does not load', () => {
  it('draws no glyph, logs it, and leaves the Sidebar standing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useSidebarChangeRequestStore.setState({ rows: new Map([[SESSION_ID, ROW]]) })
    useSidebarChangeRequestStore.setState({ linked: new Set([String(SESSION_ID)]) })

    render(
      <PanelErrorBoundary name="Sidebar">
        <ul>
          <li>
            <span data-testid="row">
              <SessionRowChangeRequest session={session()} detailed={false} />
            </span>
          </li>
        </ul>
        <Suspense fallback={null}>
          <LazySidebarChangeRequestReader sessions={[session()]} />
        </Suspense>
      </PanelErrorBoundary>,
    )

    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('[sidebar] Change request glyphs did not load'),
      ),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    await vi.waitFor(() => expect(screen.getByTestId('row')).toBeEmptyDOMElement())
    // No glyph will come, so no row keeps a place for one.
    expect(useSidebarChangeRequestStore.getState().linked).toBeNull()
  })
})
