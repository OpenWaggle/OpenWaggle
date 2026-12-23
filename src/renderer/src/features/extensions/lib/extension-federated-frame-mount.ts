import { matchBy } from '@openwaggle/ts-match'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { safeDecodeUnknown } from '@shared/schema'
import { jsonValueSchema } from '@shared/schemas/validation'
import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import type { JsonValue } from '@shared/types/json'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import extensionFrameBootstrapUrl from './extension-frame-bootstrap?worker&url'
import {
  decodeExtensionFrameMessage,
  extensionFrameConfig,
  postFrameMessage,
} from './extension-frame-host'
import { handleFrameInvoke } from './extension-frame-invocation'
import { createExtensionFrameSyntaxRequests } from './extension-frame-syntax-requests'
import { createFrameFolderChooser, openFrameExternalUrl } from './extension-frame-window-actions'

const logger = createRendererLogger('extension-frame')

export type MountStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'mounted' }
  | { readonly kind: 'error'; readonly message: string }

export interface ReportedMountStatus {
  readonly mountKey: string
  readonly status: MountStatus
}

interface MountExtensionFrameInput {
  readonly entry: ExtensionContributionRegistryEntry
  readonly frame: HTMLIFrameElement | null
  readonly frameId: string
  readonly frameRuntimeSupported: boolean
  readonly getCurrentFrameWindow: () => Window | null | undefined
  readonly moduleUrl: string | null
  readonly mountKey: string
  readonly onSurfaceAction?: (actionId: string, payload?: JsonValue) => void
  readonly reportHeight?: (height: number) => void
  readonly reportStatus: (status: ReportedMountStatus) => void
  readonly surfacePayloadJson?: string
}

export function missingEntryPathStatus() {
  return {
    kind: 'error',
    message: 'Extension contribution is missing its runtime module entry path.',
  } satisfies MountStatus
}

export function supportsExtensionExecutionPlacement(entry: ExtensionContributionRegistryEntry) {
  return (
    entry.execution === OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENT.HOST_RENDERER ||
    entry.execution === OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENT.FRAME
  )
}

export function supportsExtensionFrameRuntimeKind(entry: ExtensionContributionRegistryEntry) {
  return (
    entry.runtime === OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME.FEDERATED_MODULE ||
    entry.runtime === OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME.TRUSTED_RENDERER
  )
}

export function supportsExtensionFrameRuntime(entry: ExtensionContributionRegistryEntry) {
  return supportsExtensionFrameRuntimeKind(entry) && supportsExtensionExecutionPlacement(entry)
}

export function federatedModuleMountKey(
  entry: ExtensionContributionRegistryEntry,
  moduleUrl: string | null,
  surfacePayloadJson: string | undefined,
) {
  return JSON.stringify([
    [entry.extensionId, entry.extensionName, entry.extensionVersion],
    [entry.contributionId, entry.title, entry.family],
    entry.runtime ?? '',
    entry.execution ?? '',
    entry.packagePath,
    entry.contentHash,
    entry.sessionId ?? '',
    entry.invocationBinding ?? '',
    entry.projectPaths,
    entry.networkOrigins ?? [],
    moduleUrl,
    surfacePayloadJson === undefined ? ['absent'] : ['present', surfacePayloadJson],
  ])
}

export function federatedModuleSurfacePayloadJson(surfacePayload: JsonValue | undefined) {
  return surfacePayload === undefined ? undefined : JSON.stringify(surfacePayload)
}

function surfacePayloadFromJson(surfacePayloadJson: string | undefined) {
  if (surfacePayloadJson === undefined) {
    return undefined
  }

  try {
    const decoded = safeDecodeUnknown(jsonValueSchema, JSON.parse(surfacePayloadJson))
    return decoded.success ? decoded.data : undefined
  } catch {
    return undefined
  }
}

function absoluteRendererUrl(url: string) {
  return new URL(url, window.location.href).toString()
}

function unregisterExtensionFrameLogged(frameId: string, registrationId: string) {
  void api
    .unregisterExtensionFrame({ frameId, registrationId })
    .catch((error: unknown) => logger.warn('Unregister failed', { error: String(error) }))
}

function registerProtocolFrame(input: {
  readonly entry: ExtensionContributionRegistryEntry
  readonly frame: HTMLIFrameElement
  readonly frameId: string
  readonly isActive: () => boolean
  readonly reportMountStatus: (status: MountStatus) => void
}) {
  let registrationId: string | null = null
  void api
    .registerExtensionFrame({
      frameId: input.frameId,
      bootstrapUrl: absoluteRendererUrl(extensionFrameBootstrapUrl),
      ...(input.entry.networkOrigins && { networkOrigins: input.entry.networkOrigins }),
    })
    .then((result) => {
      if (!input.isActive()) {
        unregisterExtensionFrameLogged(input.frameId, result.registrationId)
        return
      }

      registrationId = result.registrationId
      input.frame.src = result.frameUrl
    })
    .catch((error: unknown) => {
      if (!input.isActive()) {
        return
      }

      input.reportMountStatus({
        kind: 'error',
        message: error instanceof Error ? error.message : String(error),
      })
    })

  return () => {
    if (registrationId !== null) {
      unregisterExtensionFrameLogged(input.frameId, registrationId)
    }
  }
}

export function initialMountStatus(input: {
  readonly frameRuntimeSupported: boolean
  readonly moduleUrl: string | null
}) {
  if (!input.frameRuntimeSupported) {
    return { kind: 'idle' } satisfies MountStatus
  }

  return input.moduleUrl === null ? missingEntryPathStatus() : ({ kind: 'loading' } as const)
}

interface FrameMountRuntime {
  active: boolean
  configured: boolean
  reportedHeight: number | null
  readonly syntaxRequests: ReturnType<typeof createExtensionFrameSyntaxRequests>
  readonly chooseFolder: ReturnType<typeof createFrameFolderChooser>
}

function createFrameMessageHandler(
  input: MountExtensionFrameInput,
  runtime: FrameMountRuntime,
  frameConfig: ReturnType<typeof extensionFrameConfig>,
) {
  function reportMountStatus(status: MountStatus) {
    input.reportStatus({ mountKey: input.mountKey, status })
  }

  function reportFrameHeight(height: number) {
    if (!Number.isFinite(height) || height <= 0) return
    const nextHeight = Math.ceil(height)
    if (runtime.reportedHeight === nextHeight) return
    runtime.reportedHeight = nextHeight
    input.reportHeight?.(nextHeight)
  }

  function configureFrame(frameWindow: Window) {
    if (runtime.configured) return
    runtime.configured = true
    postFrameMessage(frameWindow, input.frameId, { type: 'configure', config: frameConfig })
  }

  return function handleFrameMessage(event: MessageEvent<unknown>) {
    const currentFrameWindow = input.getCurrentFrameWindow()
    if (!runtime.active || !currentFrameWindow || event.source !== currentFrameWindow) return
    const frameMessage = decodeExtensionFrameMessage(event.data, input.frameId)
    if (frameMessage === null) return

    matchBy(frameMessage, 'type')
      .with('ready', () => configureFrame(currentFrameWindow))
      .with('mounted', () => reportMountStatus({ kind: 'mounted' }))
      .with('error', 'cleanup-error', (message) => {
        reportMountStatus({ kind: 'error', message: message.message })
      })
      .with('open-external', (message) => {
        void openFrameExternalUrl(message.url)
      })
      .with('choose-folder', (message) => {
        void runtime.chooseFolder(message.input).then((result) => {
          if (!runtime.active) return
          postFrameMessage(currentFrameWindow, input.frameId, {
            type: 'choose-folder-result',
            requestId: message.requestId,
            result,
          })
        })
      })
      .with('resize', (message) => reportFrameHeight(message.height))
      .with('surface-action', (message) => {
        input.onSurfaceAction?.(message.actionId, message.payload)
      })
      .with('syntax-highlight', (message) => {
        runtime.syntaxRequests.highlight(
          message.requestId,
          message.input,
          () => runtime.active,
          (result) => {
            postFrameMessage(currentFrameWindow, input.frameId, {
              type: 'syntax-highlight-result',
              requestId: message.requestId,
              result,
            })
          },
        )
      })
      .with('syntax-highlight-cancel', (message) =>
        runtime.syntaxRequests.cancel(message.requestId),
      )
      .with('invoke', (message) => {
        void handleFrameInvoke({
          entry: input.entry,
          frameId: input.frameId,
          frameWindow: currentFrameWindow,
          message,
          shouldPostResult: () => runtime.active,
        })
      })
      .exhaustive()
  }
}

export function mountExtensionFrame(input: MountExtensionFrameInput) {
  if (!input.frameRuntimeSupported) {
    return
  }

  const runtime: FrameMountRuntime = {
    active: true,
    configured: false,
    reportedHeight: null,
    syntaxRequests: createExtensionFrameSyntaxRequests(),
    chooseFolder: createFrameFolderChooser(input.entry.extensionName),
  }
  const frame = input.frame
  const resolvedModuleUrl = input.moduleUrl
  if (!frame || resolvedModuleUrl === null) {
    return () => {
      runtime.active = false
    }
  }
  const mountModuleUrl = resolvedModuleUrl
  const surfacePayload = surfacePayloadFromJson(input.surfacePayloadJson)
  const frameConfig = extensionFrameConfig({
    entry: input.entry,
    moduleUrl: mountModuleUrl,
    ...(surfacePayload === undefined ? {} : { surfacePayload }),
  })

  if (!frame.contentWindow) {
    queueMicrotask(() => {
      if (!runtime.active) {
        return
      }
      input.reportStatus({
        mountKey: input.mountKey,
        status: { kind: 'error', message: 'Extension frame is unavailable.' },
      })
    })
    return () => {
      runtime.active = false
    }
  }

  const handleFrameMessage = createFrameMessageHandler(input, runtime, frameConfig)

  window.addEventListener('message', handleFrameMessage)
  const unregisterProtocolFrame = registerProtocolFrame({
    entry: input.entry,
    frame,
    frameId: input.frameId,
    isActive: () => runtime.active,
    reportMountStatus: (status) => input.reportStatus({ mountKey: input.mountKey, status }),
  })

  return () => {
    runtime.active = false
    runtime.syntaxRequests.dispose()
    const currentFrameWindow = frame.contentWindow
    if (currentFrameWindow) {
      postFrameMessage(currentFrameWindow, input.frameId, { type: 'dispose' })
    }
    frame.removeAttribute('src')
    unregisterProtocolFrame()
    window.removeEventListener('message', handleFrameMessage)
  }
}
