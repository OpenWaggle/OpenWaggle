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

const SAVED_AT = Date.UTC(2026, 11, 20, 12)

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

function overview(githubCom: SourceControlHostEntry['credential']) {
  const value: SourceControlHostsOverview = {
    cliInstalled: { gh: true, glab: true, src: false },
    hosts: [
      githubHost('github.com', githubCom),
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
  return value
}

const OVERVIEW = overview({
  savedTokenAt: null,
  inUse: { source: 'cli', cli: 'gh', account: 'me' },
})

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
  await screen.findByRole('listitem', { name: 'github.com' })
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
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

  it('says once what each GitHub host signs in with, with one way of writing a login', async () => {
    await renderSection()

    const github = hostRow('github.com')
    expect(within(github).getByText(metaPart('Signed in as @me'))).toBeInTheDocument()
    expect(within(github).queryByText(/gh account/u)).toBeNull()
    expect(within(github).getByRole('button', { name: 'Add token for github.com' })).toBeVisible()
    const saved = hostRow('ghe.corp.example')
    // The Host asked the host who the saved token signs in as.
    expect(within(saved).getByText(metaPart('Token for @octo-corp'))).toBeInTheDocument()
    const savedOn = within(saved).getByText(/^saved /u)
    expect(savedOn).toHaveAttribute('title', expect.stringMatching(/^Saved /u))
    // Checking a request out still uses gh, so a row on a token names gh's sign-in too.
    expect(within(saved).getByText(metaPart('gh signed in as @me'))).toBeInTheDocument()
    expect(within(saved).getByRole('button', { name: 'Replace token for ghe.corp.example' }))
    expect(within(saved).getByRole('button', { name: 'Remove token for ghe.corp.example' }))
    expect(
      within(hostRow('code.corp.example')).getByText(
        metaPart('GH_ENTERPRISE_TOKEN from the environment'),
      ),
    ).toBeInTheDocument()
    expect(within(hostRow('git.corp.example')).queryByRole('button', { name: /token/u })).toBeNull()
  })

  it('saves a pasted token through the Host, then reads the hosts again', async () => {
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Add token for github.com' }))
    const field = screen.getByLabelText('Personal access token for github.com')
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
    await waitFor(() => expect(screen.queryByLabelText(/Personal access token/u)).toBeNull())
    await waitFor(() => expect(mocks.getSourceControlHosts).toHaveBeenCalledTimes(2))
    expect(within(hostRow('github.com')).getByRole('status')).toHaveTextContent('Token saved.')
  })

  it('swaps the trigger for the field, focuses it, and hands focus back on Cancel', async () => {
    await renderSection()
    const row = hostRow('github.com')

    fireEvent.click(within(row).getByRole('button', { name: 'Add token for github.com' }))

    expect(within(row).getByLabelText('Personal access token for github.com')).toHaveFocus()
    expect(within(row).queryByRole('button', { name: 'Add token for github.com' })).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }))
    expect(within(row).queryByLabelText(/Personal access token/u)).toBeNull()
    expect(within(row).getByRole('button', { name: 'Add token for github.com' })).toHaveFocus()
  })

  it('closes on Escape, and focuses Replace token once a save makes the token saved', async () => {
    mocks.getSourceControlHosts
      .mockResolvedValueOnce(OVERVIEW)
      .mockResolvedValue(
        overview({ savedTokenAt: SAVED_AT, inUse: { source: 'settings', account: 'me' } }),
      )
    await renderSection()
    const row = hostRow('github.com')

    fireEvent.click(within(row).getByRole('button', { name: 'Add token for github.com' }))
    fireEvent.keyDown(within(row).getByLabelText(/Personal access token/u), { key: 'Escape' })
    expect(within(row).getByRole('button', { name: 'Add token for github.com' })).toHaveFocus()

    fireEvent.click(within(row).getByRole('button', { name: 'Add token for github.com' }))
    fireEvent.change(within(row).getByLabelText(/Personal access token/u), {
      target: { value: 'ghp_good' },
    })
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }))

    expect(
      await within(row).findByRole('button', { name: 'Replace token for github.com' }),
    ).toHaveFocus()
    expect(within(row).getByText(metaPart('Token for @me'))).toBeInTheDocument()
  })

  it('ties a refusal to the field, keeps the field open, and clears it on edit', async () => {
    mocks.saveSourceControlHostToken.mockResolvedValue({ ok: false, message: 'Not a token.' })
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Replace token for ghe.corp.example' }))
    const field = screen.getByLabelText('New personal access token for ghe.corp.example')
    // The saved token never comes back to the window.
    expect(field).toHaveValue('')
    expect(field).not.toHaveAttribute('aria-invalid')
    fireEvent.change(field, { target: { value: 'bad token' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Not a token.')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field.getAttribute('aria-describedby')?.split(' ')).toContain(alert.id)
    expect(field).toHaveAccessibleDescription(expect.stringContaining('Not a token.'))
    // The refusal was about the token it refused: editing the field clears it.
    fireEvent.change(field, { target: { value: '' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field).not.toHaveAttribute('aria-invalid')
  })

  it('says what the token needs and links to where a token is made', async () => {
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Add token for github.com' }))
    const field = screen.getByLabelText(/Personal access token/u)
    expect(field).toHaveAccessibleDescription(
      expect.stringContaining('read and write pull requests and contents'),
    )
    expect(screen.getByRole('link', { name: /Create a token on github.com/u })).toHaveAttribute(
      'href',
      'https://github.com/settings/personal-access-tokens/new',
    )
  })

  it('shows Save as busy without moving focus or the layout', async () => {
    const answer = deferred<{ ok: true }>()
    mocks.saveSourceControlHostToken.mockReturnValue(answer.promise)
    await renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Add token for github.com' }))
    const field = screen.getByLabelText(/Personal access token/u)
    fireEvent.change(field, { target: { value: 'ghp_slow' } })
    fireEvent.submit(field)

    const save = await screen.findByRole('button', { name: 'Save' })
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'))
    expect(save).not.toBeDisabled()
    expect(field).toHaveAttribute('readonly')
    expect(field.closest('form')).toHaveAttribute('aria-busy', 'true')
    // A second submit while saving sends nothing more, and the save cannot be cancelled.
    fireEvent.submit(field)
    expect(mocks.saveSourceControlHostToken).toHaveBeenCalledTimes(1)
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(cancel).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(cancel)
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(field).toBeInTheDocument()
    expect(field).toHaveFocus()

    answer.resolve({ ok: true })
    await waitFor(() => expect(screen.queryByLabelText(/Personal access token/u)).toBeNull())
  })

  it('asks before removing a saved token, and Cancel returns to Remove token', async () => {
    await renderSection()
    const row = hostRow('ghe.corp.example')

    fireEvent.click(within(row).getByRole('button', { name: 'Remove token for ghe.corp.example' }))

    expect(mocks.removeSourceControlHostToken).not.toHaveBeenCalled()
    const question = within(row).getByRole('group', {
      name: 'Remove the token for ghe.corp.example',
    })
    expect(question).toHaveTextContent('It cannot be shown again.')
    // The safe answer has focus, and the token buttons give way to the question.
    expect(within(question).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(within(row).queryByRole('button', { name: /^Replace token/u })).toBeNull()
    fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }))
    expect(
      within(row).getByRole('button', { name: 'Remove token for ghe.corp.example' }),
    ).toHaveFocus()
    expect(mocks.removeSourceControlHostToken).not.toHaveBeenCalled()
  })

  it('removes a saved token once confirmed, showing the removal as busy', async () => {
    const answer = deferred<{ ok: true }>()
    mocks.removeSourceControlHostToken.mockReturnValue(answer.promise)
    await renderSection()
    const row = hostRow('ghe.corp.example')

    fireEvent.click(within(row).getByRole('button', { name: 'Remove token for ghe.corp.example' }))
    const question = within(row).getByRole('group', { name: /^Remove the token/u })
    const confirm = within(question).getByRole('button', { name: 'Remove token' })
    fireEvent.click(confirm)

    await waitFor(() => expect(confirm).toHaveAttribute('aria-disabled', 'true'))
    expect(question).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(confirm)
    expect(mocks.removeSourceControlHostToken).toHaveBeenCalledTimes(1)
    expect(mocks.removeSourceControlHostToken).toHaveBeenCalledWith({
      provider: 'github',
      host: 'ghe.corp.example',
    })
    answer.resolve({ ok: true })
    await waitFor(() => expect(within(row).queryByRole('group')).toBeNull())
    expect(within(row).getByRole('status')).toHaveTextContent('Token removed.')
  })

  it('keeps the question open with the reason when the Host does not remove the token', async () => {
    mocks.removeSourceControlHostToken.mockResolvedValue({
      ok: false,
      message: 'OpenWaggle could not remove the token for ghe.corp.example.',
    })
    await renderSection()
    const row = hostRow('ghe.corp.example')

    fireEvent.click(within(row).getByRole('button', { name: 'Remove token for ghe.corp.example' }))
    fireEvent.click(within(row).getByRole('button', { name: 'Remove token' }))

    expect(await within(row).findByRole('alert')).toHaveTextContent(
      'OpenWaggle could not remove the token for ghe.corp.example.',
    )
    expect(within(row).getByRole('group', { name: /^Remove the token/u })).toBeInTheDocument()
  })

  it('says where each provider’s requests get their sign-in', async () => {
    await renderSection()

    const intro = screen.getByText(/^GitHub requests try a token saved here/u)
    expect(intro).toHaveTextContent(
      "GitHub requests try a token saved here, then a token variable such as GH_TOKEN, then your gh sign-in. Checking out a pull request always uses gh. TanStack Source requests try a token saved here, then SRC_TOKEN on src's default host, then your src sign-in. GitLab uses glab.",
    )
  })
})
