import { EXTENSION_FRAME_MESSAGE_CHANNEL } from '@shared/constants/extension-frame'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type {
  ExtensionContributionRegistryEntry,
  ExtensionContributionRegistryView,
} from '@shared/types/extensions'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CUSTOM_INTERACTION_RESPONSE_ACTION_ID } from '@/features/extensions'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { CHAT_COMPOSER_EXTENSION_DIALOGS_HOST } from '../../lib/chat-composer-extension-dialogs-host'
import {
  ChatComposerExtensionDialogs,
  installChatComposerExtensionDialogsHost,
} from '../ChatComposerExtensionDialogs'

installChatComposerExtensionDialogsHost(CHAT_COMPOSER_EXTENSION_DIALOGS_HOST)

const PROJECT_PATH = '/test/project'
const EXTENSION_FRAME_URL_PREFIX = 'openwaggle-extension-frame://frame/frames/'

const apiMock = vi.hoisted(() => ({
  registerExtensionFrame: vi.fn(),
  unregisterExtensionFrame: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: apiMock,
}))

function extensionDialogEntry({
  kind,
  title = 'GitHub approval dialog',
  scope = {
    kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
    label: 'Project',
    projectPath: PROJECT_PATH,
  },
  packagePath = `${PROJECT_PATH}/.openwaggle/extensions/github-fixture`,
  manifestPath = `${PROJECT_PATH}/.openwaggle/extensions/github-fixture/openwaggle.extension.json`,
  contentHash = 'abcdef',
  sdkCompatible = true,
}: {
  readonly kind: string
  readonly title?: string
  readonly scope?: ExtensionContributionRegistryEntry['scope']
  readonly packagePath?: string
  readonly manifestPath?: string
  readonly contentHash?: string
  readonly sdkCompatible?: boolean
}) {
  const entry: ExtensionContributionRegistryEntry = {
    extensionId: 'github-fixture',
    extensionName: 'GitHub Fixture',
    extensionVersion: '1.0.0',
    scope,
    packagePath,
    manifestPath,
    contentHash,
    projectPaths: [PROJECT_PATH],
    appliesToAllRequestedProjects: true,
    family: OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.DIALOGS,
    contributionId: 'github.approval-dialog',
    title,
    label: title,
    runtime: OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME.FEDERATED_MODULE,
    execution: OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENT.HOST_RENDERER,
    entryPath: 'dist/dialog.js',
    matches: { interactionKinds: [kind] },
    eligibility: {
      runtimeEnabled: true,
      enabled: true,
      sdkCompatible,
      disabledProjectPaths: [],
    },
    diagnostics: [],
  }
  return entry
}

function extensionDialogRegistry(kind: string) {
  return {
    projectPaths: [PROJECT_PATH],
    entries: [extensionDialogEntry({ kind })],
  } satisfies ExtensionContributionRegistryView
}

function pendingInteraction() {
  return {
    interactionId: 'interaction-1',
    sessionId: SessionId('session-1'),
    runId: 'run-1',
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: 1,
    title: 'Approve action?',
    message: 'The extension wants to proceed.',
    purpose: 'user-input',
  } satisfies AgentLoopInteraction
}

function extensionFrame(title: string) {
  const frame = screen.getByTitle(`Extension module: ${title}`)
  if (!(frame instanceof HTMLIFrameElement)) {
    throw new Error('Expected extension dialog iframe.')
  }
  return frame
}

function extensionFrameWindow(frame: HTMLIFrameElement) {
  const frameWindow = frame.contentWindow
  if (!frameWindow) {
    throw new Error('Expected extension dialog iframe window.')
  }
  return frameWindow
}

function stableExtensionFrameWindow(frame: HTMLIFrameElement) {
  const frameWindow = extensionFrameWindow(frame)
  Object.defineProperty(frame, 'contentWindow', {
    configurable: true,
    value: frameWindow,
  })
  return frameWindow
}

function extensionFrameId(frame: HTMLIFrameElement) {
  const frameId = frame.getAttribute('data-extension-frame-id')
  if (!frameId) {
    throw new Error('Expected extension dialog iframe id.')
  }
  return frameId
}

function dispatchSurfaceAction(frame: HTMLIFrameElement, actionId: string, payload: unknown) {
  const frameWindow = stableExtensionFrameWindow(frame)
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frameWindow,
      data: {
        channel: EXTENSION_FRAME_MESSAGE_CHANNEL,
        frameId: extensionFrameId(frame),
        type: 'surface-action',
        actionId,
        payload,
      },
    }),
  )
}

function noOpRespond() {
  return vi.fn().mockResolvedValue(undefined)
}

describe('ChatComposerExtensionDialogs', () => {
  // Extension dialogs are a lazy chunk; load it once so each opened dialog renders on first await.
  beforeAll(async () => {
    await import('@/features/extensions/components')
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    apiMock.registerExtensionFrame.mockReset()
    apiMock.unregisterExtensionFrame.mockReset()
    apiMock.registerExtensionFrame.mockImplementation((input: { readonly frameId: string }) =>
      Promise.resolve({
        frameUrl: `${EXTENSION_FRAME_URL_PREFIX}${encodeURIComponent(input.frameId)}/index.html`,
        registrationId: `registration-${input.frameId}`,
      }),
    )
    apiMock.unregisterExtensionFrame.mockResolvedValue(undefined)
  })

  it('opens matching extension dialog contributions from compact composer launchers', async () => {
    render(
      <ChatComposerExtensionDialogs
        agentInteractions={[pendingInteraction()]}
        extensionProjectPaths={[PROJECT_PATH]}
        extensionRegistry={extensionDialogRegistry('confirm')}
        onRespond={noOpRespond()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /extensions/i }))
    fireEvent.click(screen.getByRole('button', { name: /github approval dialog/i }))

    expect(
      await screen.findByRole('dialog', { name: 'GitHub approval dialog' }),
    ).toBeInTheDocument()
    expect(screen.getByTitle('Extension module: GitHub approval dialog')).toBeInTheDocument()
  })

  it('does not render composer launchers without matching dialog contributions', () => {
    render(
      <ChatComposerExtensionDialogs
        agentInteractions={[pendingInteraction()]}
        extensionProjectPaths={[PROJECT_PATH]}
        extensionRegistry={extensionDialogRegistry('select')}
        onRespond={noOpRespond()}
      />,
    )

    expect(screen.queryByRole('button', { name: /extensions/i })).not.toBeInTheDocument()
  })

  it('opens the selected package when global and project dialogs share an id', async () => {
    render(
      <ChatComposerExtensionDialogs
        agentInteractions={[pendingInteraction()]}
        extensionProjectPaths={[PROJECT_PATH]}
        extensionRegistry={{
          projectPaths: [PROJECT_PATH],
          entries: [
            extensionDialogEntry({
              kind: 'confirm',
              title: 'Global approval dialog',
              scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND, label: 'Global' },
              packagePath: '/test/user-data/extensions/github-fixture',
              manifestPath: '/test/user-data/extensions/github-fixture/openwaggle.extension.json',
              contentHash: 'global-hash',
              sdkCompatible: false,
            }),
            extensionDialogEntry({
              kind: 'confirm',
              title: 'Project approval dialog',
              contentHash: 'project-hash',
            }),
          ],
        }}
        onRespond={noOpRespond()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /extensions/i }))
    fireEvent.click(screen.getByRole('button', { name: /project approval dialog/i }))

    expect(
      await screen.findByRole('dialog', { name: 'Project approval dialog' }),
    ).toBeInTheDocument()
    expect(screen.getByTitle('Extension module: Project approval dialog')).toBeInTheDocument()
    expect(screen.queryByText('Extension dialog blocked')).not.toBeInTheDocument()
  })

  it('submits pending Pi interaction responses from composer-launched extension dialogs', async () => {
    const interaction = pendingInteraction()
    const onRespond = vi.fn().mockResolvedValue(undefined)

    render(
      <ChatComposerExtensionDialogs
        agentInteractions={[interaction]}
        extensionProjectPaths={[PROJECT_PATH]}
        extensionRegistry={extensionDialogRegistry('confirm')}
        onRespond={onRespond}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /extensions/i }))
    fireEvent.click(screen.getByRole('button', { name: /github approval dialog/i }))

    await screen.findByRole('dialog', { name: 'GitHub approval dialog' })
    const frame = extensionFrame('GitHub approval dialog')
    await waitFor(() => {
      expect(frame).toHaveAttribute('src', expect.stringContaining(EXTENSION_FRAME_URL_PREFIX))
    })

    dispatchSurfaceAction(frame, CUSTOM_INTERACTION_RESPONSE_ACTION_ID, {
      kind: 'confirm',
      accepted: false,
    })

    await waitFor(() => {
      expect(onRespond).toHaveBeenCalledWith(interaction, { kind: 'confirm', accepted: false })
    })
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'GitHub approval dialog' }),
      ).not.toBeInTheDocument()
    })
  })

  it('ignores duplicate surface responses while the interaction response is pending', async () => {
    const interaction = pendingInteraction()
    let resolveResponse: (() => void) | undefined
    const onRespond = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveResponse = resolve
        }),
    )

    render(
      <ChatComposerExtensionDialogs
        agentInteractions={[interaction]}
        extensionProjectPaths={[PROJECT_PATH]}
        extensionRegistry={extensionDialogRegistry('confirm')}
        onRespond={onRespond}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /extensions/i }))
    fireEvent.click(screen.getByRole('button', { name: /github approval dialog/i }))

    await screen.findByRole('dialog', { name: 'GitHub approval dialog' })
    const frame = extensionFrame('GitHub approval dialog')
    await waitFor(() => {
      expect(frame).toHaveAttribute('src', expect.stringContaining(EXTENSION_FRAME_URL_PREFIX))
    })

    dispatchSurfaceAction(frame, CUSTOM_INTERACTION_RESPONSE_ACTION_ID, {
      kind: 'confirm',
      accepted: true,
    })
    dispatchSurfaceAction(frame, CUSTOM_INTERACTION_RESPONSE_ACTION_ID, {
      kind: 'confirm',
      accepted: false,
    })

    expect(onRespond).toHaveBeenCalledTimes(1)
    resolveResponse?.()
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'GitHub approval dialog' }),
      ).not.toBeInTheDocument()
    })
  })
})
