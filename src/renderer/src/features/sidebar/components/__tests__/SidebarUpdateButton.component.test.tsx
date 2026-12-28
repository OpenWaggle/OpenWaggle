import type { UpdateStatus } from '@shared/types/updater'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarUpdateButton } from '../SidebarUpdateButton'

const mocks = vi.hoisted(() => {
  const listener: { current: ((status: UpdateStatus) => void) | null } = { current: null }
  return {
    getUpdateStatus: vi.fn<() => Promise<UpdateStatus>>(),
    installUpdate: vi.fn<() => Promise<void>>(),
    installUpdateNow: vi.fn<() => Promise<void>>(),
    listener,
    unsubscribe: vi.fn(),
  }
})

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getUpdateStatus: mocks.getUpdateStatus,
    installUpdate: mocks.installUpdate,
    installUpdateNow: mocks.installUpdateNow,
    onUpdateStatus: (listener: (status: UpdateStatus) => void) => {
      mocks.listener.current = listener
      return mocks.unsubscribe
    },
  },
}))

function broadcast(status: UpdateStatus) {
  act(() => mocks.listener.current?.(status))
}

beforeEach(() => {
  mocks.getUpdateStatus.mockReset().mockResolvedValue({ type: 'idle' })
  mocks.installUpdate.mockReset().mockResolvedValue(undefined)
  mocks.installUpdateNow.mockReset().mockResolvedValue(undefined)
  mocks.listener.current = null
  mocks.unsubscribe.mockReset()
})

describe('SidebarUpdateButton', () => {
  it('renders nothing while there is no update', async () => {
    const { container } = render(<SidebarUpdateButton />)
    await waitFor(() => expect(mocks.getUpdateStatus).toHaveBeenCalledOnce())
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the update already downloaded when it mounts', async () => {
    mocks.getUpdateStatus.mockResolvedValue({ type: 'downloaded', version: '1.0.0' })
    render(<SidebarUpdateButton />)

    const button = await screen.findByRole('button', { name: 'Restart to update to v1.0.0' })
    expect(button).toHaveAttribute('title', 'Restart to update to v1.0.0')
    expect(button).toHaveAttribute('data-update-state', 'ready')
    // An icon, not a label: the words live in the tooltip and the popover.
    expect(button).not.toHaveTextContent('Restart')
  })

  it('does not let a late first read undo a newer broadcast', async () => {
    let resolveRead: (status: UpdateStatus) => void = () => {}
    mocks.getUpdateStatus.mockReturnValue(
      new Promise((resolve) => {
        resolveRead = resolve
      }),
    )
    render(<SidebarUpdateButton />)

    broadcast({ type: 'installing', version: '1.0.0' })
    await act(async () => resolveRead({ type: 'downloaded', version: '1.0.0' }))

    expect(await screen.findByRole('button', { name: 'Installing v1.0.0…' })).toBeInTheDocument()
  })

  it('opens an opaque popover that installs the ready update', async () => {
    render(<SidebarUpdateButton />)
    broadcast({ type: 'downloaded', version: '1.0.0' })

    fireEvent.click(await screen.findByRole('button', { name: 'Restart to update to v1.0.0' }))
    const dialog = screen.getByRole('dialog', { name: 'v1.0.0 is ready' })
    expect(dialog).toHaveClass('bg-bg-secondary')
    // Restart to update quits the app, so focus starts on the harmless Later.
    expect(screen.getByRole('button', { name: 'Later' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
    expect(mocks.installUpdate).toHaveBeenCalledOnce()
    expect(mocks.installUpdateNow).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('counts the runs it waits for and offers Restart now', async () => {
    render(<SidebarUpdateButton />)
    broadcast({ type: 'downloaded', version: '1.0.0', waitingForRuns: 2 })

    const button = await screen.findByRole('button', {
      name: 'v1.0.0 installs when 2 agent runs finish',
    })
    expect(button).toHaveTextContent('2')

    fireEvent.click(button)
    expect(screen.getByText('Stops 2 agent runs')).toBeInTheDocument()
    // The popover focuses its first button, so the harmless choice comes before Restart now.
    const keepWaiting = screen.getByRole('button', { name: 'Keep waiting' })
    expect(keepWaiting).toHaveFocus()
    fireEvent.click(keepWaiting)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mocks.installUpdateNow).not.toHaveBeenCalled()

    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: 'Restart now' }))
    expect(mocks.installUpdateNow).toHaveBeenCalledOnce()
    expect(mocks.installUpdate).not.toHaveBeenCalled()
  })

  it('closes the popover when the update moves on, keeping the same trigger', async () => {
    render(<SidebarUpdateButton />)
    broadcast({ type: 'downloaded', version: '1.0.0' })
    const trigger = await screen.findByRole('button', { name: 'Restart to update to v1.0.0' })
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    broadcast({ type: 'downloaded', version: '1.0.0', waitingForRuns: 1 })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // Same element, so focus restored on close lands on a button that still exists.
    expect(screen.getByRole('button', { name: 'v1.0.0 installs when 1 agent run finishes' })).toBe(
      trigger,
    )
  })

  it('keeps a downloaded update and its open popover through a re-check', async () => {
    render(<SidebarUpdateButton />)
    broadcast({ type: 'downloaded', version: '1.0.0', waitingForRuns: 1 })
    const trigger = await screen.findByRole('button', {
      name: 'v1.0.0 installs when 1 agent run finishes',
    })
    fireEvent.click(trigger)

    broadcast({ type: 'checking' })
    broadcast({ type: 'available', version: '1.0.0' })
    broadcast({ type: 'downloaded', version: '1.0.0', waitingForRuns: 1 })

    expect(screen.getByRole('button', { name: /installs when 1 agent run finishes/ })).toBe(trigger)
    expect(screen.getByRole('dialog', { name: 'Restarting when idle' })).toBeInTheDocument()
  })

  it('does not reopen a popover when the state it was opened for comes back', async () => {
    render(<SidebarUpdateButton />)
    broadcast({ type: 'downloaded', version: '1.0.0', waitingForRuns: 1 })
    fireEvent.click(
      await screen.findByRole('button', { name: /installs when 1 agent run finishes/ }),
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    broadcast({ type: 'downloaded', version: '1.0.0', installFailure: 'failed' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    broadcast({ type: 'downloaded', version: '1.0.0', waitingForRuns: 1 })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('reports download progress and disappears when the update is withdrawn', async () => {
    render(<SidebarUpdateButton />)
    broadcast({ type: 'downloading', version: '1.0.0', percent: 42 })

    const button = await screen.findByRole('button', { name: 'Downloading v1.0.0' })
    // The name stays put while it downloads; the tooltip carries the percentage.
    expect(button).toHaveAttribute('title', 'Downloading v1.0.0 · 42%')
    broadcast({ type: 'downloading', version: '1.0.0', percent: 43 })
    expect(button).toHaveAccessibleName('Downloading v1.0.0')
    fireEvent.click(button)
    expect(screen.getByRole('progressbar', { name: 'Update download' })).toHaveAttribute(
      'aria-valuenow',
      '43',
    )

    broadcast({ type: 'not-available' })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
