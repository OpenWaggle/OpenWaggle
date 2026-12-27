import type { SourceControlAttention } from '@shared/types/git'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { SourceControlAttentionNotice } from '../SourceControlAttentionNotice'

/* The Session Summary's notice for a TanStack Source host (#702, pull request 5). */

const navigate = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: { configureSourceControl: vi.fn(), copyToClipboard: vi.fn(), openExternal: vi.fn() },
}))

const NOT_SIGNED_IN = {
  kind: 'not-signed-in',
  provider: 'tanstack-source',
  host: 'src.corp.example',
  cli: 'src',
  environmentTokenIgnored: true,
  ignoredTokenVariables: ['SRC_TOKEN'],
} as const satisfies SourceControlAttention

function renderNotice(attention: SourceControlAttention, websiteUrl: string | null = null) {
  renderWithQueryClient(
    <SourceControlAttentionNotice
      label="Change request setup"
      attention={attention}
      terminal={null}
      websiteUrl={websiteUrl}
      onRecheck={() => Promise.resolve()}
    />,
  )
}

beforeEach(() => {
  navigate.mockReset()
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, browserLinkTarget: 'system' },
    isLoaded: true,
  })
})

describe('SourceControlAttentionNotice on TanStack Source', () => {
  // Fails against the GitLab branch of TokenSourcesNote, which said "OpenWaggle uses src's stored
  // sign-in, not SRC_TOKEN" for every provider but GitHub.
  it('says where a TanStack Source sign-in comes from and what to run', () => {
    renderNotice(NOT_SIGNED_IN)

    expect(
      screen.getByText(
        "To read, create and merge pull requests, OpenWaggle uses a token saved in Settings, then SRC_TOKEN on src's default host, then src's sign-in. SRC_TOKEN does not apply to src.corp.example.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('env -u SRC_TOKEN src auth login --hostname src.corp.example'),
    ).toBeInTheDocument()
  })

  // Fails against providerSiteLabel naming only GitHub and GitLab, which said "Open on
  // source.tanstack.com".
  it('names TanStack Source on the way out to its site', () => {
    renderNotice(
      { ...NOT_SIGNED_IN, host: 'source.tanstack.com', ignoredTokenVariables: [] },
      'https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/7',
    )

    expect(screen.getByRole('button', { name: 'Open on TanStack Source' })).toBeInTheDocument()
  })

  // Failed against CliMissingBody in SourceControlAttentionParts.tsx, which said "Install src to see
  // pull requests" and offered only the install, though a saved token is all TanStack Source needs.
  it('leads a host with no credential and no src with the token in Settings', () => {
    renderNotice({
      kind: 'cli-missing',
      provider: 'tanstack-source',
      host: 'src.corp.example',
      cli: 'src',
    })

    expect(screen.getByText('Sign in to TanStack Source to see pull requests')).toBeInTheDocument()
    expect(screen.queryByText(/Install src to see/u)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save a token in Settings' }))
    expect(navigate).toHaveBeenCalledWith({ to: '/settings/$tab', params: { tab: 'connections' } })
    expect(screen.getByText('Or install src:')).toBeInTheDocument()
  })

  it('keeps gh first for GitHub, which checks out with it, and offers the token after its guide', () => {
    renderNotice({ kind: 'cli-missing', provider: 'github', host: 'github.com', cli: 'gh' })

    expect(screen.getByText('Install gh to see pull requests')).toBeInTheDocument()
    const actions = screen.getAllByRole('button').map((button) => button.textContent)
    expect(actions.indexOf('Save a token in Settings')).toBe(actions.indexOf('Install guide') + 1)
  })

  it('offers GitLab no token, since glab is its only sign-in', () => {
    renderNotice({ kind: 'cli-missing', provider: 'gitlab', host: 'gitlab.com', cli: 'glab' })

    expect(screen.getByText('Install glab to see merge requests')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save a token in Settings' })).toBeNull()
  })
})
