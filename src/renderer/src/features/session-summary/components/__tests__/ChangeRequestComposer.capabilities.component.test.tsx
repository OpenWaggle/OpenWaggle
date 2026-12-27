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
    renderRow({ create: false, draftRequests: false, browserCreate: true })

    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()
  })

  it.each([
    ['can create', { create: true, draftRequests: false, browserCreate: true }],
    ['has no driver', null],
    ['was not resolved', undefined],
  ] as const)('offers Create for a host that %s', (_case, creation) => {
    renderRow(creation)
    expect(screen.getByRole('button', { name: 'Create PR' })).toBeInTheDocument()
  })

  // Fails against CreationActions in ChangeRequestComposerActions.tsx, which always drew Create
  // draft.
  it('leaves Create draft out for a host without drafts', async () => {
    renderComposer({ vcs: statusWith({ create: true, draftRequests: false, browserCreate: true }) })

    expect(await screen.findByRole('button', { name: 'Create PR' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create draft PR' })).toBeNull()
  })

  it('offers Create draft for a host with drafts', async () => {
    renderComposer({ vcs: statusWith({ create: true, draftRequests: true, browserCreate: true }) })

    expect(await screen.findByRole('button', { name: 'Create draft PR' })).toBeInTheDocument()
  })

  // Failed against ChangeRequestComposer.tsx, which decided the browser button by the provider id
  // (`!== 'tanstack-source'`) and drew it for any host the Host said has no page.
  it('offers no browser page a host says it does not have', async () => {
    // A GitHub status: the flag, not the provider, decides.
    renderComposer({
      vcs: {
        ...vcsStatus('github', false),
        changeRequestCreation: { create: true, draftRequests: true, browserCreate: false },
      },
    })

    expect(await screen.findByRole('button', { name: 'Create PR' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open PR in browser' })).toBeNull()
  })

  // Failed against `changeRequestCreation?.browserCreate !== false` in ChangeRequestComposer.tsx,
  // which drew a dead button for a TanStack Source Session until the remote status answered.
  it.each([
    ['before the remote status answers', undefined],
    ['when its support did not load', null],
  ] as const)('offers no browser page to TanStack Source %s', async (_case, creation) => {
    renderComposer({ vcs: statusWith(creation) })

    expect(await screen.findByRole('button', { name: 'Create PR' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open PR in browser' })).toBeNull()
  })

  it.each([
    [
      'says it has the page',
      statusWith({ create: true, draftRequests: true, browserCreate: true }),
    ],
    ['is GitHub, before the remote status answers', vcsStatus('github', false)],
  ] as const)('offers the browser page for a host that %s', async (_case, vcs) => {
    renderComposer({ vcs })

    expect(await screen.findByRole('button', { name: 'Open PR in browser' })).toBeInTheDocument()
  })
})
