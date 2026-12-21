import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

vi.mock('@/shared/lib/ipc', async () => {
  const support = await import('./extensions-page-test-support')
  return { api: support.fakeExtensionsApi }
})

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: () => ({
    settings: { projectPath: '/tmp/project', recentProjects: [], projectDisplayNames: {} },
  }),
}))

vi.mock('@/features/sessions/hooks', () => ({ useSessions: () => ({ sessions: [] }) }))

import { ExtensionsSection } from '../sections/ExtensionsSection'
import { fakeExtensionsApi, resetExtensionsHost } from './extensions-page-test-support'

describe('ExtensionsSection install box', () => {
  beforeEach(() => {
    resetExtensionsHost()
  })

  it('installs a typed source for every project and lists it', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    expect(
      screen.getByText(
        'An extension runs code on your computer with your permissions. Install only what you trust.',
      ),
    ).toBeInTheDocument()
    const field = screen.getByRole('textbox', { name: 'Install from' })
    expect(screen.getByRole('button', { name: 'Install' })).toBeDisabled()

    fireEvent.change(field, { target: { value: '  npm:@acme/quota@1.2.0 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Installed quota name 1.0.0.')
    expect(fakeExtensionsApi.installExtension).toHaveBeenCalledWith({
      source: 'npm:@acme/quota@1.2.0',
      scope: { kind: 'global' },
    })
    expect(field).toHaveValue('')
    expect(await screen.findByText('quota name')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Installed (1)' })).toBeInTheDocument()
  })

  it('keeps the source and says why when the install fails', async () => {
    fakeExtensionsApi.installExtension.mockRejectedValueOnce(
      new Error('"nope" is not a git repository.'),
    )
    renderWithQueryClient(<ExtensionsSection />)
    const field = screen.getByRole('textbox', { name: 'Install from' })
    fireEvent.change(field, { target: { value: 'git:nope' } })
    fireEvent.submit(field)

    expect(await screen.findByRole('alert')).toHaveTextContent('"nope" is not a git repository.')
    expect(field).toHaveValue('git:nope')
  })

  // QA of 5fd648188: an install error stayed on screen across tabs and pages.
  it('drops an install error on another tab and when the page is left', async () => {
    fakeExtensionsApi.installExtension.mockRejectedValueOnce(new Error('Could not reach npm.'))
    const view = renderWithQueryClient(<ExtensionsSection />)
    const field = screen.getByRole('textbox', { name: 'Install from' })
    fireEvent.change(field, { target: { value: 'npm:quota' } })
    fireEvent.submit(field)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach npm.')

    fireEvent.click(screen.getByRole('tab', { name: 'Browse' }))
    expect(screen.queryByRole('alert')).toBeNull()

    fakeExtensionsApi.installExtension.mockRejectedValueOnce(new Error('Could not reach npm.'))
    fireEvent.submit(field)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    view.unmount()
    renderWithQueryClient(<ExtensionsSection />)
    expect(await screen.findByRole('textbox', { name: 'Install from' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['Choose a .zip', 'zip', '/tmp/zips/quota'],
    ['Choose a folder', 'folder', '/tmp/quota'],
  ] as const)('installs what %s picks', async (button, kind, chosen) => {
    fakeExtensionsApi.selectExtensionInstallSource.mockImplementationOnce(async () => chosen)
    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(screen.getByRole('button', { name: button }))

    expect(await screen.findByRole('status')).toHaveTextContent('Installed quota name.')
    expect(fakeExtensionsApi.selectExtensionInstallSource).toHaveBeenCalledWith(kind)
    expect(fakeExtensionsApi.installExtension).toHaveBeenCalledWith({
      source: chosen,
      scope: { kind: 'global' },
    })
  })

  it('installs nothing when the dialog is cancelled', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
    await waitFor(() => expect(fakeExtensionsApi.selectExtensionInstallSource).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Choose a folder' })).toBeEnabled(),
    )
    expect(fakeExtensionsApi.installExtension).not.toHaveBeenCalled()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
