import type { NetworkProxyState } from '@shared/types/network-proxy'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { NetworkProxySection } from '../NetworkProxySection'

const mocks = vi.hoisted(() => ({
  getNetworkProxy: vi.fn(),
  saveNetworkProxy: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const FROM_SHELL: NetworkProxyState = {
  saved: null,
  environment: 'http://shell.example:3128',
  active: { address: 'http://shell.example:3128', source: 'environment' },
  problem: null,
}

beforeEach(() => {
  mocks.getNetworkProxy.mockReset().mockResolvedValue(FROM_SHELL)
  mocks.saveNetworkProxy.mockReset()
})

describe('NetworkProxySection', () => {
  it("shows the shell's proxy in use and that a change needs no restart", async () => {
    renderWithQueryClient(<NetworkProxySection />)

    expect(await screen.findByRole('status')).toHaveTextContent(
      "In use: http://shell.example:3128, from your shell's proxy variables.",
    )
    expect(screen.getByText(/with no restart/u)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })

  it('saves an address and shows the saved proxy with its credentials hidden', async () => {
    mocks.saveNetworkProxy.mockResolvedValue({
      ok: true,
      state: {
        saved: 'http://***@proxy.example:8080',
        environment: null,
        active: { address: 'http://***@proxy.example:8080', source: 'settings' },
        problem: null,
      },
    })
    renderWithQueryClient(<NetworkProxySection />)
    const field = await screen.findByLabelText('Proxy address')

    fireEvent.change(field, { target: { value: 'http://ana:secret@proxy.example:8080' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'In use: http://***@proxy.example:8080, from this setting.',
      ),
    )
    expect(mocks.saveNetworkProxy).toHaveBeenCalledWith('http://ana:secret@proxy.example:8080')
    expect(field).toHaveValue('')
    expect(field).toHaveAttribute('placeholder', 'http://***@proxy.example:8080')
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })

  it('shows the error that names a refused proxy', async () => {
    const error =
      'The proxy socks5://proxy.example:1080 uses socks5. OpenWaggle supports http and https proxies.'
    mocks.saveNetworkProxy.mockResolvedValue({ ok: false, error })
    renderWithQueryClient(<NetworkProxySection />)
    const field = await screen.findByLabelText('Proxy address')

    fireEvent.change(field, { target: { value: 'socks5://proxy.example:1080' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(error)
    expect(field).toHaveAttribute('aria-invalid', 'true')
  })
})
