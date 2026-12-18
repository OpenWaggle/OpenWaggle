import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const api = vi.hoisted(() => ({
  listMcpSecrets: vi.fn(),
  setMcpSecret: vi.fn(),
  removeMcpSecret: vi.fn(),
  listUnopenedSecrets: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api }))

import { McpSecretsPanel } from '../McpSecretsPanel'

async function save(name: string, value: string) {
  const form = await screen.findByRole('form', { name: 'Add secret' })
  fireEvent.change(within(form).getByLabelText('Secret name'), { target: { value: name } })
  fireEvent.change(within(form).getByLabelText('Secret value'), { target: { value } })
  fireEvent.click(within(form).getByRole('button', { name: /Save/ }))
  return form
}

describe('Settings > MCP > Secrets', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.listMcpSecrets.mockResolvedValue([])
    api.listUnopenedSecrets.mockResolvedValue({ webSearchKeys: [], mcpSecrets: [] })
  })

  it('asks again for a secret an older version saved that the keychain would not open', async () => {
    api.listMcpSecrets.mockResolvedValue([{ name: 'SAVED', createdAt: 1, updatedAt: 1 }])
    api.listUnopenedSecrets.mockResolvedValue({
      webSearchKeys: [],
      mcpSecrets: ['GITHUB_TOKEN', 'SAVED'],
    })
    renderWithQueryClient(<McpSecretsPanel />)

    const list = await screen.findByRole('list', { name: 'Secrets to enter again' })
    expect(
      within(list).getByText(/Saved by an older version of OpenWaggle; enter it again\./),
    ).toBeVisible()
    expect(within(list).getByText('GITHUB_TOKEN')).toBeVisible()
    // A secret saved again since is not asked for.
    expect(within(list).queryByText('SAVED')).not.toBeInTheDocument()

    fireEvent.click(within(list).getByRole('button', { name: 'Enter GITHUB_TOKEN again' }))
    expect(screen.getByLabelText('Secret name')).toHaveValue('GITHUB_TOKEN')
  })

  it('says it is saving while the system keychain is asked', async () => {
    api.setMcpSecret.mockReturnValue(new Promise(() => {}))
    renderWithQueryClient(<McpSecretsPanel />)

    const form = await save('TOKEN', 'value')

    expect(await within(form).findByRole('button', { name: 'Saving…' })).toBeDisabled()
  })

  it('says why a save failed, such as a keychain that did not answer', async () => {
    api.setMcpSecret.mockRejectedValue(
      new Error(
        'The system keychain did not answer within 20 s, so the MCP secret could not be read or saved.',
      ),
    )
    renderWithQueryClient(<McpSecretsPanel />)

    const form = await save('TOKEN', 'value')

    expect(await screen.findByText(/The system keychain did not answer within 20 s/)).toBeVisible()
    expect(within(form).getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('says it is deleting, not saving, while a secret is deleted', async () => {
    api.listMcpSecrets.mockResolvedValue([{ name: 'OLD', createdAt: 1, updatedAt: 1 }])
    api.removeMcpSecret.mockReturnValue(new Promise(() => {}))
    renderWithQueryClient(<McpSecretsPanel />)

    fireEvent.click(await screen.findByRole('button', { name: 'Delete secret OLD' }))

    const deleting = await screen.findByRole('button', { name: 'Deleting secret OLD' })
    expect(deleting).toHaveAttribute('aria-busy', 'true')
    const form = screen.getByRole('form', { name: 'Add secret' })
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled()
  })
})
