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
      'In use: http://shell.example:3128, from your shell.',
    )
    expect(screen.getByText(/with no restart/u)).toBeInTheDocument()
    expect(screen.getByLabelText('Proxy address')).toHaveAttribute(
      'placeholder',
      'http://proxy.example.com:8080',
    )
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
        'In use: http://***@proxy.example:8080, saved here.',
      ),
    )
    expect(mocks.saveNetworkProxy).toHaveBeenCalledWith('http://ana:secret@proxy.example:8080')
    expect(field).toHaveValue('')
    // The example address, not the saved one: the line under the field names that.
    expect(field).toHaveAttribute('placeholder', 'http://proxy.example.com:8080')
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

  // The address is written, but the proxy could not be applied: the section shows what is saved.
  it('says the address is saved and not in use when it could not be applied', async () => {
    const problem =
      'The proxy http://proxy.example:8080 could not be applied: the session refused it'
    mocks.saveNetworkProxy.mockResolvedValue({
      ok: false,
      error: 'The address is saved, but it is not in use.',
      state: { ...FROM_SHELL, saved: 'http://proxy.example:8080', problem },
    })
    renderWithQueryClient(<NetworkProxySection />)
    const field = await screen.findByLabelText('Proxy address')

    fireEvent.change(field, { target: { value: 'http://proxy.example:8080' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The address is saved, but it is not in use.',
    )
    expect(screen.getByText(problem)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    expect(field).toHaveValue('')
    expect(field).not.toHaveAttribute('aria-invalid')
  })

  it('says what Remove does, and removes the saved proxy for the shell one', async () => {
    const saved: NetworkProxyState = {
      ...FROM_SHELL,
      saved: 'http://***@proxy.example:8080',
      active: { address: 'http://***@proxy.example:8080', source: 'settings' },
    }
    mocks.getNetworkProxy.mockResolvedValue(saved)
    mocks.saveNetworkProxy.mockResolvedValue({ ok: true, state: FROM_SHELL })
    renderWithQueryClient(<NetworkProxySection />)

    expect(
      await screen.findByText(
        'Remove goes back to the proxy from your shell, http://shell.example:3128.',
      ),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'In use: http://shell.example:3128, from your shell.',
      ),
    )
    expect(mocks.saveNetworkProxy).toHaveBeenCalledWith('')
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })

  it('says Remove leaves no proxy when the shell has none', async () => {
    mocks.getNetworkProxy.mockResolvedValue({
      saved: 'http://proxy.example:8080',
      environment: null,
      active: { address: 'http://proxy.example:8080', source: 'settings' },
      problem: null,
    })
    renderWithQueryClient(<NetworkProxySection />)

    expect(
      await screen.findByText(
        'Remove turns the proxy off, and requests go straight to the internet.',
      ),
    ).toBeInTheDocument()
  })

  // A hand-edited setting that is not valid turns off the shell's proxy as well.
  it('shows why no proxy is in use when the saved one is not valid', async () => {
    const problem =
      'This is not a valid proxy address. One looks like http://user:password@host:port.'
    mocks.getNetworkProxy.mockResolvedValue({
      saved: '(not a valid proxy address)',
      environment: 'http://shell.example:3128',
      active: null,
      problem,
    })
    renderWithQueryClient(<NetworkProxySection />)

    expect(await screen.findByRole('status')).toHaveTextContent(
      'No proxy is in use. Requests go straight to the internet.',
    )
    expect(screen.getByText(problem)).toBeInTheDocument()
    expect(screen.getByLabelText('Proxy address')).toHaveAttribute(
      'placeholder',
      'http://proxy.example.com:8080',
    )
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })

  // The field always starts empty, so "leave it empty" can only describe a profile with none saved.
  it('says how the shell proxy is used, for a saved address and for none', async () => {
    const { unmount } = renderWithQueryClient(<NetworkProxySection />)

    expect(await screen.findByText(/Until you save an address/u)).toBeInTheDocument()
    unmount()
    mocks.getNetworkProxy.mockResolvedValue({ ...FROM_SHELL, saved: 'http://proxy.example:8080' })
    renderWithQueryClient(<NetworkProxySection />)

    expect(await screen.findByText(/Remove it to use/u)).toBeInTheDocument()
    expect(screen.queryByText(/Leave it empty/u)).not.toBeInTheDocument()
  })

  it('shows Removing… on Remove while it removes, and leaves Save as it is', async () => {
    mocks.getNetworkProxy.mockResolvedValue({ ...FROM_SHELL, saved: 'http://proxy.example:8080' })
    mocks.saveNetworkProxy.mockReturnValue(new Promise(() => undefined))
    renderWithQueryClient(<NetworkProxySection />)

    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))

    expect(await screen.findByRole('button', { name: 'Removing…' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(screen.queryByText('Saving…')).not.toBeInTheDocument()
  })
})
