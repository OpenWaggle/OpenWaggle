import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  createPreferencesMock,
  createWorktreeApiMocks,
  entry,
  inventory,
  PROJECT,
  rowTitled,
} from './worktree-inventory-fixtures'

// Filled in each test, so the mocked modules read the test's own API and preferences.
const mocks = vi.hoisted(() => {
  const api: object = {}
  const preferences: object = {}
  return { api, preferences }
})
vi.mock('@/features/settings/state/preferences-store', () => ({
  usePreferencesStore: (select: (value: unknown) => unknown) => select(mocks.preferences),
}))
vi.mock('@/shared/lib/ipc', () => ({ api: mocks.api }))

import { WorktreesSection } from '../WorktreesSection'

const REFUSAL =
  "Submodule lib has commits that are not on its remote's branches, some possibly only in its reflog. Push the ones you want to keep, or force-remove to discard them."

let api = createWorktreeApiMocks()

beforeEach(() => {
  api = createWorktreeApiMocks()
  Object.assign(mocks.api, api)
  Object.assign(mocks.preferences, createPreferencesMock())
})

/*
 * A worktree whose only work was in a submodule was listed as safe, and its plain Remove was then
 * refused. It now needs a decision with Remove's own sentence, and the row offers the removal that
 * can go through: a discard, which the confirmation says loses the submodule's commits.
 */
describe('a worktree whose submodule holds work', () => {
  it('says what Remove would refuse, and discards it only once confirmed', async () => {
    api.getWorktreeInventory.mockResolvedValue(
      inventory([
        entry({
          path: '/wt/sub',
          group: 'decide',
          attention: [{ kind: 'submodule-work', message: REFUSAL }],
        }),
      ]),
    )
    renderWithQueryClient(<WorktreesSection />)

    const row = await rowTitled('sub')
    expect(row.getByText(REFUSAL)).toBeInTheDocument()
    fireEvent.click(row.getByRole('button', { name: 'Discard & remove sub…' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Discard the changes and remove this worktree?',
    })
    expect(within(dialog).getByRole('alert')).toHaveTextContent(REFUSAL)
    expect(dialog).toHaveTextContent(
      'with the repositories of its submodules and any commits only they hold',
    )
    const confirm = within(dialog).getByRole('button', { name: 'Discard & remove' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)

    await waitFor(() =>
      expect(api.removeGitWorktree).toHaveBeenCalledWith(PROJECT, { path: '/wt/sub', force: true }),
    )
  })
})
