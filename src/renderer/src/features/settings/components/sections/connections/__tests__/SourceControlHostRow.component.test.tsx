import type { SourceControlHostEntry } from '@shared/types/git'
import { QueryClientProvider } from '@tanstack/react-query'
import { fromAny } from '@total-typescript/shoehorn'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/queries/query-keys'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { SourceControlHostRow } from '../SourceControlHostRow'

const mocks = vi.hoisted(() => ({ saveSourceControlHostToken: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const GITHUB: SourceControlHostEntry = {
  host: 'code.corp.example',
  provider: 'github',
  source: 'user-choice',
  cli: 'gh',
  unsupported: false,
  cliInstalled: true,
  accounts: [{ login: 'me', active: true }],
  credential: { savedTokenAt: null, inUse: { source: 'cli', cli: 'gh', account: 'me' } },
}

function row(entry: SourceControlHostEntry) {
  return (
    <ul>
      <SourceControlHostRow entry={entry} />
    </ul>
  )
}

describe('a Source control host row', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.saveSourceControlHostToken.mockResolvedValue({ ok: true })
  })

  it('shows no token row for a Host from before saved tokens, which sends no credential', () => {
    // An older Session Host leaves `credential` out of each host entry altogether.
    const older = fromAny<SourceControlHostEntry, object>({
      host: 'github.com',
      provider: 'github',
      source: 'public-host',
      cli: 'gh',
      unsupported: false,
      cliInstalled: true,
      accounts: [{ login: 'me', active: true }],
    })
    renderWithQueryClient(row(older))

    const item = screen.getByRole('listitem', { name: 'github.com' })
    expect(within(item).queryByRole('button', { name: /token/u })).toBeNull()
  })

  it('takes an open token form away when the host stops being a GitHub host', () => {
    const { client, rerender } = renderWithQueryClient(row(GITHUB))
    fireEvent.click(screen.getByRole('button', { name: 'Add token for code.corp.example' }))
    expect(screen.getByLabelText(/Personal access token/u)).toBeInTheDocument()

    rerender(
      <QueryClientProvider client={client}>
        {row({ ...GITHUB, provider: 'gitlab', cli: 'glab', credential: null })}
      </QueryClientProvider>,
    )

    expect(screen.queryByLabelText(/Personal access token/u)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('reads open change-request panels again after a save, so a refusal there clears', async () => {
    const { client } = renderWithQueryClient(row(GITHUB))
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    fireEvent.click(screen.getByRole('button', { name: 'Add token for code.corp.example' }))
    fireEvent.change(screen.getByLabelText(/Personal access token/u), {
      target: { value: 'ghp_pasted' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.changeRequestPanels }),
    )
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.sourceControlHosts })
  })
})
