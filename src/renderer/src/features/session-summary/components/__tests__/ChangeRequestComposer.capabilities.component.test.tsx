import {
  type ChangeRequestCapabilities,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChangeRequestSummaryRow } from '../SessionChangeRequestSections'
import {
  renderComposer,
  setupChangeRequestComposerMocks,
  vcsStatus,
} from './change-request-composer.test-harness'

/* Create and Create draft follow the host's flags (#702, pull request 5). */

const flags = vi.hoisted(() => {
  const state: { current: ChangeRequestCapabilities | null } = { current: null }
  return state
})

vi.mock('../../model/session-host-capabilities', () => ({
  sessionHostCapabilities: () => flags.current,
}))

function renderRow() {
  render(
    <ChangeRequestSummaryRow
      gitStatus={null}
      vcsStatus={vcsStatus('tanstack-source', false)}
      remoteVcsState="loaded"
      terminal={null}
      onCreate={vi.fn()}
      onRefresh={vi.fn()}
      onRecheckSourceControl={vi.fn(async () => undefined)}
    />,
  )
}

beforeEach(() => {
  flags.current = null
  setupChangeRequestComposerMocks()
})

describe('creating a request on a host by its flags', () => {
  // Fails against ChangeRequestStatusRow in SessionChangeRequestSections.tsx, which drew Create
  // for every host.
  it('offers no Create row for a host that cannot create', () => {
    flags.current = NO_CHANGE_REQUEST_CAPABILITIES
    renderRow()

    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()
  })

  it('offers Create for a host that can', () => {
    flags.current = { ...NO_CHANGE_REQUEST_CAPABILITIES, create: true }
    renderRow()
    expect(screen.getByRole('button', { name: 'Create PR' })).toBeInTheDocument()
  })

  // Fails against CreationActions in ChangeRequestComposerActions.tsx, which always drew Create
  // draft.
  it('leaves Create draft out for a host without drafts', async () => {
    flags.current = { ...NO_CHANGE_REQUEST_CAPABILITIES, create: true }
    renderComposer({ provider: 'tanstack-source' })

    expect(await screen.findByRole('button', { name: 'Create PR' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create draft PR' })).toBeNull()
  })

  it('offers Create draft for a host with drafts', async () => {
    flags.current = { ...NO_CHANGE_REQUEST_CAPABILITIES, create: true, draftRequests: true }
    renderComposer({ provider: 'tanstack-source' })

    expect(await screen.findByRole('button', { name: 'Create draft PR' })).toBeInTheDocument()
  })
})
