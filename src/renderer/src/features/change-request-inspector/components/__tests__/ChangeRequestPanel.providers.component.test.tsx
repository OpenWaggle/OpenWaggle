import { WorkingPath } from '@shared/types/brand'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import {
  inspectorApi,
  panelSnapshot,
  requestDetails,
  resetInspectorApi,
} from './inspector-fixtures'

/*
 * The inspector's words and links for each provider (ADR 0109): GitLab says "Merge request" and
 * `!7`; TanStack Source is named, never taken for GitHub because its address ends in `/pull/7`.
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const SOURCE_URL = 'https://source.tanstack.com/@o/r/pull/7'
const GITLAB_URL = 'https://gitlab.com/o/r/-/merge_requests/7'
const SELF_HOSTED_URL = 'https://git.example.org/o/r/-/merge_requests/7'

function showInspector(requestUrl: string) {
  renderWithQueryClient(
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

function snapshotOn(id: 'gitlab' | 'tanstack-source', host: string, url: string) {
  const snapshot = panelSnapshot(requestDetails({ url }))
  return { ...snapshot, snapshot: { ...snapshot.snapshot, provider: { id, host } } }
}

describe('the inspector on each provider', () => {
  beforeEach(() => {
    resetInspectorApi()
  })

  // Checked against `requestNoun(provider)` in ChangeRequestPanel.tsx and `referenceText` in
  // ChangeRequestPanelContent.tsx, which wrote `#7` for every host.
  it('says Merge request and !7 on GitLab', async () => {
    inspectorApi.getChangeRequestPanel.mockResolvedValue(
      snapshotOn('gitlab', 'gitlab.com', GITLAB_URL),
    )
    showInspector(GITLAB_URL)

    expect(await screen.findByText('!7')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Merge request' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open on GitLab' })).toBeInTheDocument()
  })

  // Checked against `openOnLabel` in ChangeRequestMergeControls.tsx: `providerSiteLabel` named a
  // TanStack Source request's host by its address.
  it('names TanStack Source on its request', async () => {
    inspectorApi.getChangeRequestPanel.mockResolvedValue(
      snapshotOn('tanstack-source', 'source.tanstack.com', SOURCE_URL),
    )
    showInspector(SOURCE_URL)

    expect(await screen.findByText('#7')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Pull request' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open on TanStack Source' })).toBeInTheDocument()
  })

  // Checked against `openOnLabel(null, controller.requestUrl)` in ChangeRequestPanel.tsx:
  // `providerSiteLabel` read `/pull/7` as GitHub's and offered "Open on GitHub".
  it('names TanStack Source when the request cannot be read', async () => {
    inspectorApi.getChangeRequestPanel.mockResolvedValue({
      ok: false,
      code: 'unknown',
      message: 'The provider timed out.',
    })
    showInspector(SOURCE_URL)

    expect(await screen.findByRole('alert')).toHaveTextContent('The provider timed out.')
    expect(screen.getByRole('button', { name: 'Open on TanStack Source' })).toBeInTheDocument()
  })

  // Failed against openOnLabel in inspector-links.tsx, which fell back to providerOfUrl and named
  // GitLab for any address with GitLab's path, where the Summary's row names the host.
  it('names the host of a self-hosted GitLab address it cannot read', async () => {
    inspectorApi.getChangeRequestPanel.mockResolvedValue({
      ok: false,
      code: 'unknown',
      message: 'The provider timed out.',
    })
    showInspector(SELF_HOSTED_URL)

    expect(await screen.findByRole('alert')).toHaveTextContent('The provider timed out.')
    expect(screen.getByRole('button', { name: 'Open on git.example.org' })).toBeInTheDocument()
  })

  // Checked against `controller.selected?.url ?? controller.requestUrl` in ChangeRequestPanel.tsx:
  // with no detail read, the header had no address for its noun and said "Pull request" above a
  // merge request's failure.
  it('heads a GitLab merge request it cannot read "Merge request"', async () => {
    inspectorApi.getChangeRequestPanel.mockResolvedValue({
      ok: false,
      code: 'unknown',
      message: 'glab api could not reach GitLab at git.example.org',
    })
    showInspector(SELF_HOSTED_URL)

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Merge request' })).toBeInTheDocument()
  })

  it('heads a GitLab merge request "Merge request" while it reads it', async () => {
    inspectorApi.getChangeRequestPanel.mockReturnValue(new Promise(() => {}))
    showInspector(SELF_HOSTED_URL)

    expect(await screen.findByText('Loading request…')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Merge request' })).toBeInTheDocument()
  })

  it('names GitLab on a self-hosted server the Host read the request through', async () => {
    inspectorApi.getChangeRequestPanel.mockResolvedValue(
      snapshotOn('gitlab', 'git.example.org', SELF_HOSTED_URL),
    )
    showInspector(SELF_HOSTED_URL)

    expect(await screen.findByText('!7')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open on GitLab' })).toBeInTheDocument()
  })
})
