import type { SourceControlHostEntry } from '@shared/types/git'
import { fromAny } from '@total-typescript/shoehorn'
import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { SourceControlHostRow } from '../SourceControlHostRow'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({}),
}))

describe('a Source control host row', () => {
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
    renderWithQueryClient(
      <ul>
        <SourceControlHostRow entry={older} />
      </ul>,
    )

    const row = screen.getByRole('listitem', { name: 'github.com' })
    expect(within(row).queryByRole('button', { name: /token/u })).toBeNull()
  })
})
