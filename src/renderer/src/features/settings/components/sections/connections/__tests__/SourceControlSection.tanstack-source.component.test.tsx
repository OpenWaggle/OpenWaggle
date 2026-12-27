import type { SourceControlHostEntry, SourceControlHostsOverview } from '@shared/types/git'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { SourceControlSection } from '../SourceControlSection'

/* TanStack Source hosts in Settings > Connections > Source control (#702, pull request 5). */

const mocks = vi.hoisted(() => ({
  configureSourceControl: vi.fn(),
  copyToClipboard: vi.fn(),
  getChangeRequestOpenDestination: vi.fn(),
  getSourceControlHosts: vi.fn(),
  saveSourceControlHostToken: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const SAVED_AT = Date.UTC(2026, 11, 20, 12)

function sourceHost(
  host: string,
  accounts: SourceControlHostEntry['accounts'],
  credential: SourceControlHostEntry['credential'],
) {
  const entry: SourceControlHostEntry = {
    host,
    provider: 'tanstack-source',
    source: host === 'source.tanstack.com' ? 'public-host' : 'cli-sign-in',
    cli: 'src',
    unsupported: false,
    cliInstalled: true,
    accounts,
    credential,
  }
  return entry
}

const OVERVIEW: SourceControlHostsOverview = {
  cliInstalled: { gh: false, glab: false, src: true },
  hosts: [
    sourceHost('source.tanstack.com', [{ login: 'river', active: true }], {
      savedTokenAt: null,
      inUse: { source: 'environment', variable: 'SRC_TOKEN', account: 'river' },
    }),
    sourceHost('src.corp.example', [{ login: 'river', active: true }], {
      savedTokenAt: SAVED_AT,
      inUse: { source: 'settings', account: 'river-corp' },
    }),
    sourceHost('src.lab.example', [], { savedTokenAt: null, inUse: null }),
    {
      host: 'svn.corp.example',
      provider: null,
      unsupported: true,
      source: 'user-choice',
      cli: null,
      cliInstalled: false,
      accounts: [],
      credential: null,
    },
  ],
}

/** One part of a row's second line; a login inside it sits in its own element. */
function metaPart(text: string) {
  return (_content: string, element: Element | null) =>
    element?.parentElement?.tagName === 'P' && element.textContent === text
}

function hostRow(host: string) {
  return screen.getByRole('listitem', { name: host })
}

async function renderSection() {
  renderWithQueryClient(<SourceControlSection />)
  await screen.findByRole('listitem', { name: 'source.tanstack.com' })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getSourceControlHosts.mockResolvedValue(OVERVIEW)
  mocks.getChangeRequestOpenDestination.mockResolvedValue({
    destination: 'inspector',
    source: 'default',
  })
  mocks.configureSourceControl.mockResolvedValue({ ok: true })
  mocks.saveSourceControlHostToken.mockResolvedValue({ ok: true })
})

describe('a TanStack Source host in Settings', () => {
  it('names its account and where its credential comes from, as a GitHub row does', async () => {
    await renderSection()

    const publicHost = hostRow('source.tanstack.com')
    expect(within(publicHost).getByLabelText('Provider for source.tanstack.com')).toHaveValue(
      'tanstack-source',
    )
    expect(within(publicHost).getByText(metaPart('SRC_TOKEN for @river'))).toBeInTheDocument()
    expect(within(publicHost).getByText(metaPart('src signed in as @river'))).toBeInTheDocument()
    const saved = hostRow('src.corp.example')
    expect(within(saved).getByText(metaPart('Token for @river-corp'))).toBeInTheDocument()
    expect(within(saved).getByRole('button', { name: 'Replace token for src.corp.example' }))
    const signedOut = hostRow('src.lab.example')
    expect(within(signedOut).getByText('Not signed in')).toBeInTheDocument()
    expect(within(signedOut).getByRole('button', { name: 'Add token for src.lab.example' }))
  })

  // Fails against `if (target.provider !== 'github') return null` in SourceControlTokenForm.tsx's
  // TokenHint, and `provider !== 'github'` in source-control-token-page.ts.
  it('says what its token needs and links to the host’s token page', async () => {
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Add token for source.tanstack.com' }))

    const field = screen.getByLabelText(/Personal access token/u)
    expect(field).toHaveAccessibleDescription(
      'It needs read and write access to repositories and pull requests. A personal token starts with tsp_. Create a token on source.tanstack.com',
    )
    expect(
      screen.getByRole('link', { name: /Create a token on source.tanstack.com/u }),
    ).toHaveAttribute('href', 'https://source.tanstack.com/settings/tokens')
  })

  it('shows the src sign-in command for a host src has no login for', async () => {
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Sign in to src.lab.example' }))

    expect(
      screen.getByText('env -u SRC_TOKEN src auth login --hostname src.lab.example'),
    ).toBeInTheDocument()
  })

  // Fails against the GitHub and GitLab options of source-control-providers.ts.
  it('is a provider to choose when adding a host', async () => {
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Add host…' }))
    fireEvent.change(screen.getByLabelText('Hostname'), { target: { value: 'src.new.example' } })
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'tanstack-source' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() =>
      expect(mocks.configureSourceControl).toHaveBeenCalledWith({
        kind: 'set-host-provider',
        host: 'src.new.example',
        provider: 'tanstack-source',
      }),
    )
  })

  // Fails against "Not GitHub or GitLab" in SourceControlHostMeta.tsx and "Neither" in
  // source-control-providers.ts, which read wrong once there are three providers.
  it('names the three providers for a host that runs none of them', async () => {
    await renderSection()

    const unsupported = hostRow('svn.corp.example')
    expect(
      within(unsupported).getByText('Not GitHub, GitLab or TanStack Source'),
    ).toBeInTheDocument()
    const select = within(unsupported).getByLabelText('Provider for svn.corp.example')
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['GitHub', 'GitLab', 'TanStack Source', 'None of these'])
  })
})
