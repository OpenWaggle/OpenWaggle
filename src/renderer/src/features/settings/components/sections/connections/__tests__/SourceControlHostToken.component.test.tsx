import type { SourceControlHostEntry, SourceControlHostsOverview } from '@shared/types/git'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { SourceControlSection } from '../SourceControlSection'

const mocks = vi.hoisted(() => ({
  getChangeRequestOpenDestination: vi.fn(),
  getSourceControlHosts: vi.fn(),
  removeSourceControlHostToken: vi.fn(),
  saveSourceControlHostToken: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const SAVED_AT = Date.UTC(2026, 11, 20)

function githubHost(host: string, credential: SourceControlHostEntry['credential']) {
  const entry: SourceControlHostEntry = {
    host,
    provider: 'github',
    source: 'public-host',
    cli: 'gh',
    unsupported: false,
    cliInstalled: true,
    accounts: [{ login: 'me', active: true }],
    credential,
  }
  return entry
}

const OVERVIEW: SourceControlHostsOverview = {
  cliInstalled: { gh: true, glab: true },
  hosts: [
    githubHost('github.com', {
      savedTokenAt: null,
      inUse: { source: 'cli', cli: 'gh', account: 'me' },
    }),
    githubHost('ghe.corp.example', {
      savedTokenAt: SAVED_AT,
      inUse: { source: 'settings', account: 'octo-corp' },
    }),
    githubHost('code.corp.example', {
      savedTokenAt: null,
      inUse: { source: 'environment', variable: 'GH_ENTERPRISE_TOKEN', account: null },
    }),
    {
      host: 'git.corp.example',
      provider: 'gitlab',
      source: 'user-choice',
      cli: 'glab',
      unsupported: false,
      cliInstalled: true,
      accounts: [],
      credential: null,
    },
  ],
}

function hostRow(host: string) {
  return screen.getByRole('listitem', { name: host })
}

async function renderSection() {
  renderWithQueryClient(<SourceControlSection />)
  await screen.findByRole('listitem', { name: 'github.com' })
}

describe('a Source control host row token', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getSourceControlHosts.mockResolvedValue(OVERVIEW)
    mocks.getChangeRequestOpenDestination.mockResolvedValue({
      destination: 'inspector',
      source: 'default',
    })
    mocks.saveSourceControlHostToken.mockResolvedValue({ ok: true })
    mocks.removeSourceControlHostToken.mockResolvedValue({ ok: true })
  })

  it('shows the credential each GitHub host uses and whether it has a saved token', async () => {
    await renderSection()

    const github = hostRow('github.com')
    expect(within(github).getByText('Using gh account me')).toBeInTheDocument()
    expect(within(github).queryByText('Token saved')).toBeNull()
    expect(within(github).getByRole('button', { name: 'Add a token for github.com' })).toBeVisible()
    const saved = hostRow('ghe.corp.example')
    // The Host asked the host who the saved token signs in as.
    expect(within(saved).getByText('Using a saved token for @octo-corp')).toBeInTheDocument()
    expect(within(saved).getByText('Token saved')).toBeInTheDocument()
    expect(within(saved).getByRole('button', { name: /^Replace/u })).toBeInTheDocument()
    expect(within(saved).getByRole('button', { name: /^Remove/u })).toBeInTheDocument()
    expect(
      within(hostRow('code.corp.example')).getByText(
        'Using GH_ENTERPRISE_TOKEN from the environment',
      ),
    ).toBeInTheDocument()
    expect(within(hostRow('git.corp.example')).queryByRole('button', { name: /token/u })).toBeNull()
  })

  it('saves a pasted token through the Host, then reads the hosts again', async () => {
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Add a token for github.com' }))
    const field = screen.getByLabelText('Token for github.com')
    expect(field).toHaveAttribute('type', 'password')
    fireEvent.change(field, { target: { value: '  ghp_pasted  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(mocks.saveSourceControlHostToken).toHaveBeenCalledWith({
        provider: 'github',
        host: 'github.com',
        token: 'ghp_pasted',
      }),
    )
    await waitFor(() => expect(screen.queryByLabelText('Token for github.com')).toBeNull())
    await waitFor(() => expect(mocks.getSourceControlHosts).toHaveBeenCalledTimes(2))
  })

  it('replaces a saved token from an empty field, keeping the field open on a refusal', async () => {
    mocks.saveSourceControlHostToken.mockResolvedValue({ ok: false, message: 'Not a token.' })
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Replace the token for ghe.corp.example' }))
    const field = screen.getByLabelText('Token for ghe.corp.example')
    // The saved token never comes back to the window.
    expect(field).toHaveValue('')
    fireEvent.change(field, { target: { value: 'bad token' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Not a token.')
    expect(screen.getByLabelText('Token for ghe.corp.example')).toBeInTheDocument()
    // The refusal was about the token it refused: editing the field clears it.
    fireEvent.change(field, { target: { value: '' } })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says where GitHub and GitLab requests get their sign-in', async () => {
    await renderSection()

    expect(
      screen.getByText(
        'GitHub pull requests use a token saved here, then a token variable such as GH_TOKEN, then the gh sign-in. Checking one out always uses gh. GitLab merge requests use glab.',
      ),
    ).toBeInTheDocument()
  })

  it('removes a saved token', async () => {
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Remove the token for ghe.corp.example' }))

    await waitFor(() =>
      expect(mocks.removeSourceControlHostToken).toHaveBeenCalledWith({
        provider: 'github',
        host: 'ghe.corp.example',
      }),
    )
  })
})
