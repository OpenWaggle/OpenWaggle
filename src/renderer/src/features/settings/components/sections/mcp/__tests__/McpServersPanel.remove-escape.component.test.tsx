import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { mcpServer, mcpView, PROJECT } from './mcp-section.test-fixtures'

const api = vi.hoisted(() => ({
  getMcpConfiguration: vi.fn(),
  getMcpServerStatuses: vi.fn(),
  listMcpSecrets: vi.fn(),
  removeMcpServer: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api }))

import { McpServersPanel } from '../McpServersPanel'

/** Stands in for whatever listens behind the page, such as the Composer or a Run's stop key. */
const behind = vi.fn()

describe('The MCP removal question', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.getMcpConfiguration.mockResolvedValue(mcpView([mcpServer('broken')]))
    api.getMcpServerStatuses.mockResolvedValue([])
    api.listMcpSecrets.mockResolvedValue([])
    window.addEventListener('keydown', behind)
  })

  afterEach(() => {
    window.removeEventListener('keydown', behind)
  })

  it('closes on Escape, as Cancel does, and keeps the key to itself', async () => {
    renderWithQueryClient(<McpServersPanel projectPath={PROJECT} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Open broken / }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Remove broken from')

    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus()
    expect(api.removeMcpServer).not.toHaveBeenCalled()
    expect(behind).not.toHaveBeenCalled()
  })
})
