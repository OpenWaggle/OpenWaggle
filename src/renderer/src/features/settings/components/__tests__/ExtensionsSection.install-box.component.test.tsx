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
import {
  fakeExtensionsApi,
  installedPackage,
  resetExtensionsHost,
} from './extensions-page-test-support'

describe('ExtensionsSection install box', () => {
  beforeEach(() => {
    resetExtensionsHost()
  })

  it('installs a typed source for every project and lists it', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    // With nothing installed the page opens on Browse, and installing keeps it there.
    expect(await screen.findByRole('tab', { name: 'Browse', selected: true })).toBeInTheDocument()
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
    const installed = await screen.findByRole('tab', { name: 'Installed (1)', selected: false })
    fireEvent.click(installed)
    expect(await screen.findByText('quota name')).toBeInTheDocument()
  })

  // Round-4 review: only an install from the same source is a reinstall.
  it.each([
    ['the same npm package at another version', 'npm:quota@2.0.0', 'Reinstalled quota name 1.0.0.'],
    [
      'another source',
      'https://github.com/acme/quota',
      'Replaced quota name, which was installed from npm.',
    ],
  ])('says Reinstalled or Replaced over %s', async (_case, source, notice) => {
    resetExtensionsHost({ packages: [installedPackage('quota')] })
    renderWithQueryClient(<ExtensionsSection />)
    await screen.findByRole('tab', { name: 'Installed (1)', selected: true })

    fireEvent.change(screen.getByRole('textbox', { name: 'Install from' }), {
      target: { value: source },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))

    expect(await screen.findByRole('status')).toHaveTextContent(notice)
  })

  // QA of 5fd648188: the page opened on an empty Installed tab with nothing installed.
  it.each([
    ['Browse when nothing is installed', [], 'Browse'],
    ['Installed when something is', [installedPackage('quota')], 'Installed (1)'],
  ])('opens on %s', async (_case, packages, tab) => {
    resetExtensionsHost({ packages })
    renderWithQueryClient(<ExtensionsSection />)
    expect(await screen.findByRole('tab', { name: tab, selected: true })).toBeInTheDocument()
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

    fireEvent.click(screen.getByRole('tab', { name: 'Installed (0)', selected: false }))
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
