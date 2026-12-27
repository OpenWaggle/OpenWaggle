import type { VcsStatus } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChangeRequestSummaryRow } from '../SessionChangeRequestSections'
import {
  renderComposer,
  setupChangeRequestComposerMocks,
  vcsStatus,
} from './change-request-composer.test-harness'

/* Create and Create draft follow the host's flags (#702, pull request 5). */

/** The Session's status with what the Host says the host can create. */
function statusWith(creation: VcsStatus['changeRequestCreation']) {
  const status: VcsStatus = {
    ...vcsStatus('tanstack-source', false),
    ...(creation === undefined ? {} : { changeRequestCreation: creation }),
  }
  return status
}

function renderRow(creation: VcsStatus['changeRequestCreation']) {
  render(
    <ChangeRequestSummaryRow
      gitStatus={null}
      vcsStatus={statusWith(creation)}
      remoteVcsState="loaded"
      terminal={null}
      onCreate={vi.fn()}
      onRefresh={vi.fn()}
      onRecheckSourceControl={vi.fn(async () => undefined)}
    />,
  )
}

beforeEach(() => {
  setupChangeRequestComposerMocks()
})

describe('creating a request on a host by its flags', () => {
  // Fails against ChangeRequestStatusRow in SessionChangeRequestSections.tsx, which drew Create
  // for every host.
  it('offers no Create row for a host that cannot create', () => {
    renderRow({ create: false, draftRequests: false })

    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()
  })

  it.each([
    ['can create', { create: true, draftRequests: false }],
    ['has no driver', null],
    ['was not resolved', undefined],
  ] as const)('offers Create for a host that %s', (_case, creation) => {
    renderRow(creation)
    expect(screen.getByRole('button', { name: 'Create PR' })).toBeInTheDocument()
  })

  // Fails against CreationActions in ChangeRequestComposerActions.tsx, which always drew Create
  // draft.
  it('leaves Create draft out for a host without drafts', async () => {
    renderComposer({ vcs: statusWith({ create: true, draftRequests: false }) })

    expect(await screen.findByRole('button', { name: 'Create PR' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create draft PR' })).toBeNull()
  })

  it('offers Create draft for a host with drafts', async () => {
    renderComposer({ vcs: statusWith({ create: true, draftRequests: true }) })

    expect(await screen.findByRole('button', { name: 'Create draft PR' })).toBeInTheDocument()
  })
})
