import { EXTENSION_FRAME_MESSAGE_CHANNEL } from '@shared/constants/extension-frame'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ExtensionFederatedModuleHost } from '../ExtensionFederatedModuleHost'

const apiMock = vi.hoisted(() => ({
  registerExtensionFrame: vi.fn(),
  unregisterExtensionFrame: vi.fn(),
  chooseExtensionFolder: vi.fn<(request: unknown) => Promise<string | null>>(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

const ENTRY: ExtensionContributionRegistryEntry = {
  extensionId: 'memory-notebook',
  extensionName: 'Memory Notebook',
  extensionVersion: '1.0.0',
  scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND, label: 'Global' },
  packagePath: '/tmp/extensions/memory-notebook',
  manifestPath: '/tmp/extensions/memory-notebook/openwaggle.extension.json',
  contentHash: 'abcdef',
  invocationBinding: 'host-issued-binding',
  projectPaths: [],
  appliesToAllRequestedProjects: true,
  family: OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.SETTINGS_SECTIONS,
  contributionId: 'notebook.settings',
  title: 'Notebook settings',
  label: 'Notebook settings',
  runtime: OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME.FEDERATED_MODULE,
  execution: OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENT.FRAME,
  entryPath: 'dist/settings.js',
  eligibility: {
    runtimeEnabled: true,
    enabled: true,
    sdkCompatible: true,
    disabledProjectPaths: [],
  },
  diagnostics: [],
}

function mountedFrame() {
  const frame = screen.getByTitle('Extension module: Notebook settings')
  if (!(frame instanceof HTMLIFrameElement) || frame.contentWindow === null) {
    throw new Error('Expected the extension frame.')
  }
  const frameWindow = frame.contentWindow
  Object.defineProperty(frame, 'contentWindow', { configurable: true, value: frameWindow })
  return { frame, frameWindow }
}

function askForFolder(frame: HTMLIFrameElement, frameWindow: Window) {
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frameWindow,
      data: {
        channel: EXTENSION_FRAME_MESSAGE_CHANNEL,
        frameId: frame.getAttribute('data-extension-frame-id'),
        type: 'choose-folder',
        requestId: 'folder-1',
        input: { title: 'Choose the vault' },
      },
    }),
  )
}

beforeEach(() => {
  apiMock.chooseExtensionFolder.mockReset()
  apiMock.registerExtensionFrame.mockImplementation((input: { readonly frameId: string }) =>
    Promise.resolve({
      frameUrl: `openwaggle-extension-frame://frame/frames/${input.frameId}/index.html`,
      registrationId: `registration-${input.frameId}`,
    }),
  )
  apiMock.unregisterExtensionFrame.mockResolvedValue(undefined)
})

it('answers the frame with the folder chosen in a dialog named for the extension', async () => {
  apiMock.chooseExtensionFolder.mockResolvedValue('/Users/me/Vault')
  render(<ExtensionFederatedModuleHost entry={ENTRY} />)
  const { frame, frameWindow } = mountedFrame()
  const postMessage = vi.spyOn(frameWindow, 'postMessage')

  askForFolder(frame, frameWindow)

  await waitFor(() =>
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'choose-folder-result',
        requestId: 'folder-1',
        result: { path: '/Users/me/Vault' },
      }),
      '*',
    ),
  )
  expect(apiMock.chooseExtensionFolder).toHaveBeenCalledWith({
    title: 'Memory Notebook (memory-notebook): Choose the vault',
  })
})

it('sends nothing to a frame that unmounted while its dialog was open', async () => {
  let answer: (path: string | null) => void = () => undefined
  apiMock.chooseExtensionFolder.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve
    }),
  )
  const view = render(<ExtensionFederatedModuleHost entry={ENTRY} />)
  const { frame, frameWindow } = mountedFrame()
  const postMessage = vi.spyOn(frameWindow, 'postMessage')
  askForFolder(frame, frameWindow)
  await waitFor(() => expect(apiMock.chooseExtensionFolder).toHaveBeenCalledOnce())

  view.unmount()
  answer('/Users/me/Vault')
  await Promise.resolve()
  await Promise.resolve()

  expect(postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'choose-folder-result' }),
    '*',
  )
})
