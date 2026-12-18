import type { UpdateStatus } from '@shared/types/updater'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { ShowSidebarButton } from '../ShowSidebarButton'

const mocks = vi.hoisted(() => ({ getUpdateStatus: vi.fn<() => Promise<UpdateStatus>>() }))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getUpdateStatus: mocks.getUpdateStatus,
    onUpdateStatus: () => () => undefined,
  },
}))

beforeEach(() => {
  mocks.getUpdateStatus.mockReset().mockResolvedValue({ type: 'idle' })
})

describe('ShowSidebarButton', () => {
  it('is a plain Show sidebar button while there is no update', async () => {
    const onToggleSidebar = vi.fn()
    render(<ShowSidebarButton onToggleSidebar={onToggleSidebar} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Show sidebar' }))
    expect(onToggleSidebar).toHaveBeenCalledOnce()
    expect(document.querySelector('[data-qa="show-sidebar-update-dot"]')).toBeNull()
  })

  it('moves focus to Hide sidebar, which undoes the press', async () => {
    render(
      <>
        <ShowSidebarButton onToggleSidebar={vi.fn()} />
        <Button data-qa="sidebar-hide">Hide sidebar</Button>
      </>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Show sidebar' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Hide sidebar' })).toHaveFocus())
  })

  it('says an update is waiting in the hidden sidebar', async () => {
    mocks.getUpdateStatus.mockResolvedValue({ type: 'downloaded', version: '1.0.0' })
    render(<ShowSidebarButton onToggleSidebar={vi.fn()} />)

    expect(
      await screen.findByRole('button', { name: 'Show sidebar · Restart to update to v1.0.0' }),
    ).toBeInTheDocument()
    expect(document.querySelector('[data-qa="show-sidebar-update-dot"]')).toHaveClass('bg-accent')
  })

  it('marks a failed install in red', async () => {
    mocks.getUpdateStatus.mockResolvedValue({
      type: 'downloaded',
      version: '1.0.0',
      installFailure: 'Another OpenWaggle process was running.',
    })
    render(<ShowSidebarButton onToggleSidebar={vi.fn()} />)

    expect(
      await screen.findByRole('button', { name: 'Show sidebar · v1.0.0 did not install' }),
    ).toBeInTheDocument()
    expect(document.querySelector('[data-qa="show-sidebar-update-dot"]')).toHaveClass('bg-error')
  })
})
