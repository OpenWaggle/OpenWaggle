import type { SourceControlAttention } from '@shared/types/git'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { SourceControlAttentionNotice } from '../SourceControlAttentionNotice'

/* The Session Summary's notice for a TanStack Source host (#702, pull request 5). */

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
})
