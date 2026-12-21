import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExtensionRepositoryLink } from '../sections/ExtensionRepositoryLink'

const { openExternalMock } = vi.hoisted(() => ({ openExternalMock: vi.fn() }))

vi.mock('@/shared/lib/ipc', () => ({
  api: { openExternal: openExternalMock },
}))

describe('ExtensionRepositoryLink', () => {
  beforeEach(() => {
    openExternalMock.mockReset()
    openExternalMock.mockResolvedValue(undefined)
  })

  it('opens the repository an extension was installed from in the system browser', () => {
    render(
      <ExtensionRepositoryLink
        repository="https://github.com/acme/openwaggle-issues"
        extensionTitle="Issues"
      />,
    )

    const link = screen.getByRole('button', { name: 'Open the repository of Issues' })
    expect(link).toHaveTextContent('github.com/acme/openwaggle-issues')
    fireEvent.click(link)

    expect(openExternalMock).toHaveBeenCalledWith('https://github.com/acme/openwaggle-issues')
  })

  it('shows nothing when the install recorded no repository', () => {
    const { container } = render(
      <ExtensionRepositoryLink repository={null} extensionTitle="Issues" />,
    )

    expect(container).toBeEmptyDOMElement()
  })
})
