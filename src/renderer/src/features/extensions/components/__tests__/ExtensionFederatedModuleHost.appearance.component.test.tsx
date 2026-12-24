import { EXTENSION_FRAME_MESSAGE_CHANNEL } from '@shared/constants/extension-frame'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExtensionFederatedModuleHost } from '../ExtensionFederatedModuleHost'

const apiMock = vi.hoisted(() => ({
  invokeExtension: vi.fn(),
  registerExtensionFrame: vi.fn(),
  unregisterExtensionFrame: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: apiMock,
}))

const ENTRY: ExtensionContributionRegistryEntry = {
  extensionId: 'sample-extension',
  extensionName: 'Sample Extension',
  extensionVersion: '1.0.0',
  scope: {
    kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
    label: 'Project',
    projectPath: '/tmp/project',
  },
  packagePath: '/tmp/project/.openwaggle/extensions/sample-extension',
  manifestPath: '/tmp/project/.openwaggle/extensions/sample-extension/openwaggle.extension.json',
  contentHash: 'abcdef',
  invocationBinding: 'host-issued-binding',
  projectPaths: ['/tmp/project'],
  appliesToAllRequestedProjects: true,
  family: OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.SETTINGS_SECTIONS,
  contributionId: 'sample.settings',
  title: 'Sample settings',
  label: 'Sample settings',
  runtime: OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME.FEDERATED_MODULE,
  execution: OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENT.HOST_RENDERER,
  entryPath: 'dist/settings.js',
  eligibility: {
    runtimeEnabled: true,
    enabled: true,
    sdkCompatible: true,
    disabledProjectPaths: [],
  },
  diagnostics: [],
}

function frameUrl(frameId: string) {
  return `openwaggle-extension-frame://frame/frames/${encodeURIComponent(frameId)}/index.html`
}

function extensionFrame() {
  const frame = screen.getByTitle('Extension module: Sample settings')
  if (!(frame instanceof HTMLIFrameElement)) throw new Error('Expected extension module iframe.')
  return frame
}

function frameId(frame: HTMLIFrameElement) {
  const id = frame.getAttribute('data-extension-frame-id')
  if (id === null) throw new Error('Expected extension module iframe id.')
  return id
}

/** Waits for the host to load the frame, then reports it mounted, as the frame's bootstrap does. */
async function mountFrame(frame: HTMLIFrameElement) {
  await waitFor(() => expect(frame).toHaveAttribute('src', frameUrl(frameId(frame))))
  const frameWindow = frame.contentWindow
  if (frameWindow === null) throw new Error('Expected extension module iframe window.')
  Object.defineProperty(frame, 'contentWindow', { configurable: true, value: frameWindow })
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frameWindow,
      data: { channel: EXTENSION_FRAME_MESSAGE_CHANNEL, frameId: frameId(frame), type: 'mounted' },
    }),
  )
  await waitFor(() => expect(frame.style.visibility).toBe(''))
}

// ADR 0105: an extension frame's canvas follows the Appearance, and shows only once it is themed.
describe('ExtensionFederatedModuleHost in each Appearance', () => {
  beforeEach(() => {
    apiMock.registerExtensionFrame.mockReset()
    apiMock.unregisterExtensionFrame.mockReset()
    apiMock.registerExtensionFrame.mockImplementation((input: { readonly frameId: string }) =>
      Promise.resolve({
        frameUrl: frameUrl(input.frameId),
        registrationId: `registration-${input.frameId}`,
      }),
    )
    apiMock.unregisterExtensionFrame.mockResolvedValue(undefined)
    document.documentElement.setAttribute('data-theme', 'light')
  })

  it('keeps the frame hidden until it has mounted, then shows it in the light scheme', async () => {
    render(<ExtensionFederatedModuleHost entry={ENTRY} />)
    const frame = extensionFrame()

    expect(frame.style.visibility).toBe('hidden')
    expect(frame.style.colorScheme).toBe('light')

    await mountFrame(frame)

    expect(frame.style.colorScheme).toBe('light')
  })

  it('hides the frame again and gives it the dark scheme when the Appearance turns Dark', async () => {
    render(<ExtensionFederatedModuleHost entry={ENTRY} />)
    const frame = extensionFrame()
    await mountFrame(frame)

    act(() => document.documentElement.setAttribute('data-theme', 'dark'))

    await waitFor(() => expect(frame.style.colorScheme).toBe('dark'))
    expect(frame.style.visibility).toBe('hidden')
    await waitFor(() => expect(apiMock.registerExtensionFrame).toHaveBeenCalledTimes(2))
  })

  it('takes no space under the error banner when the frame could not be registered', async () => {
    apiMock.registerExtensionFrame.mockRejectedValue(
      new Error('The frame could not be registered.'),
    )
    render(<ExtensionFederatedModuleHost entry={ENTRY} />)
    const frame = extensionFrame()

    expect(await screen.findByRole('alert')).toHaveTextContent('The frame could not be registered.')
    expect(frame.style.display).toBe('none')
  })

  it('takes no space under the error banner when the entry has no module path', () => {
    const { entryPath: _entryPath, ...withoutEntry } = ENTRY
    render(<ExtensionFederatedModuleHost entry={withoutEntry} />)

    expect(screen.getByRole('alert')).toHaveTextContent('missing its runtime module entry path')
    expect(extensionFrame().style.display).toBe('none')
    expect(apiMock.registerExtensionFrame).not.toHaveBeenCalled()
  })
})
