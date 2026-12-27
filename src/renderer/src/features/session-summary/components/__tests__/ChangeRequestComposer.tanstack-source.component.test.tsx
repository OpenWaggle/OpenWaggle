import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  preflightChangeRequest,
  renderComposer,
  setupChangeRequestComposerMocks,
  vcsStatus,
} from './change-request-composer.test-harness'

/* The composer on a TanStack Source remote, as the live look of #702's pull request 5 saw it. */

function answerAs(account: string | null, browserUrl: string | null) {
  preflightChangeRequest.mockResolvedValue({
    provider: { id: 'tanstack-source', host: 'source.tanstack.com' },
    readiness: {
      ok: true,
      status: { authenticated: true, account, host: 'source.tanstack.com' },
    },
    browserUrl,
    plannedHeadRef: 'qa/look',
  })
}

beforeEach(() => {
  setupChangeRequestComposerMocks()
})

describe('the composer on TanStack Source', () => {
  // Failed against "TanStack Source CLI ready as river." in use-change-request-preflight.ts, which
  // named the CLI though the credential was a token saved in Settings.
  it('names the sign-in, not the CLI', async () => {
    answerAs('river', null)
    renderComposer({ provider: 'tanstack-source', isDefaultRef: false })

    expect(await screen.findAllByText('Signed in to TanStack Source as river.')).not.toHaveLength(0)
    expect(screen.queryByText(/CLI/u)).toBeNull()
  })

  // Failed against the Open in browser button ChangeRequestComposerActions.tsx drew disabled for
  // a host that has no page to create a request on.
  it('offers no browser page the host does not have', async () => {
    answerAs('river', null)
    renderComposer({
      vcs: {
        ...vcsStatus('tanstack-source', false),
        changeRequestCreation: { create: true, draftRequests: true, browserCreate: false },
      },
    })

    await screen.findAllByText('Signed in to TanStack Source as river.')
    expect(screen.queryByRole('button', { name: 'Open PR in browser' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Create PR' })).toBeInTheDocument()
  })

  it('keeps GitLab’s words about glab', async () => {
    preflightChangeRequest.mockResolvedValue({
      provider: { id: 'gitlab', host: 'gitlab.com' },
      readiness: {
        ok: true,
        status: { authenticated: true, account: 'river', host: 'gitlab.com' },
      },
      browserUrl: 'https://gitlab.com/o/r/-/merge_requests/new',
      plannedHeadRef: 'qa/look',
    })
    renderComposer({ provider: 'gitlab', isDefaultRef: false })

    expect(await screen.findAllByText('GitLab CLI ready as river.')).not.toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Open MR in browser' })).toBeEnabled()
  })
})
