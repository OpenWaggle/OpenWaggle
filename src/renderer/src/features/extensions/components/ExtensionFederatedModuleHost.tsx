import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import type { JsonValue } from '@shared/types/json'
import { RefreshCw, ShieldAlert } from 'lucide-react'
import { type Dispatch, type SetStateAction, useEffect, useId, useRef, useState } from 'react'
import { useAppearanceName } from '@/shared/hooks/useAppearanceName'
import { useSyntaxTheme } from '@/shared/hooks/useSyntaxTheme'
import { useAppearancePreferencesRuntimeStore } from '@/shared/lib/appearance-preferences-runtime'
import { cn } from '@/shared/lib/cn'
import { formatDisplayPathsInText } from '@/shared/lib/display-path'
import {
  federatedModuleMountKey,
  federatedModuleSurfacePayloadJson,
  initialMountStatus,
  type MountStatus,
  mountExtensionFrame,
  type ReportedMountStatus,
  supportsExtensionExecutionPlacement,
  supportsExtensionFrameRuntime,
  supportsExtensionFrameRuntimeKind,
} from '../lib/extension-federated-frame-mount'
import { EXTENSION_FEDERATED_MODULE_IFRAME_SANDBOX } from '../lib/extension-frame-host'
import { extensionFrameColorScheme } from '../lib/extension-frame-theme'
import { createExtensionModuleUrl } from '../lib/extension-module-url'

const DEFAULT_FRAME_AUTO_MIN_HEIGHT = 96
const DEFAULT_FRAME_AUTO_MAX_HEIGHT = 520

interface ReportedFrameHeight {
  readonly mountKey: string
  readonly height: number
}

/** Records a frame's reported height for this mount, keeping the same state when unchanged. */
function heightReporter(
  mountKey: string,
  setReportedHeight: Dispatch<SetStateAction<ReportedFrameHeight | null>>,
) {
  return (height: number) => {
    setReportedHeight((previous) =>
      previous?.mountKey === mountKey && previous.height === height
        ? previous
        : { height, mountKey },
    )
  }
}

function clampFrameHeight(input: {
  readonly height: number | null
  readonly minHeight: number
  readonly maxHeight: number
}) {
  const measuredHeight = input.height ?? input.minHeight
  return Math.min(Math.max(Math.ceil(measuredHeight), input.minHeight), input.maxHeight)
}

function activeFrameHeight(input: {
  readonly mountKey: string
  readonly reportedHeight: ReportedFrameHeight | null
}) {
  return input.reportedHeight?.mountKey === input.mountKey ? input.reportedHeight.height : null
}

function hostLayout(input: {
  readonly chrome: 'bare' | 'card'
  readonly fill: boolean
  readonly shouldAutoHeight: boolean
}) {
  const containerLayout = input.fill
    ? 'flex size-full min-h-0 flex-col'
    : input.shouldAutoHeight
      ? 'flex min-h-0 flex-col'
      : 'flex min-h-55 flex-col'
  const containerChrome =
    input.chrome === 'card'
      ? 'rounded-md border border-border/70 bg-bg-secondary/30 p-3'
      : 'bg-transparent'
  const iframeClassName = input.fill
    ? 'min-h-0 w-full flex-1 bg-transparent'
    : input.shouldAutoHeight
      ? 'w-full shrink-0 bg-transparent'
      : 'min-h-55 w-full flex-1 bg-transparent'

  return { containerChrome, containerLayout, iframeClassName }
}

function statusFor(input: {
  readonly frameRuntimeSupported: boolean
  readonly moduleUrl: string | null
  readonly mountKey: string
  readonly reportedStatus: ReportedMountStatus | null
}) {
  return input.reportedStatus?.mountKey === input.mountKey
    ? input.reportedStatus.status
    : initialMountStatus({
        frameRuntimeSupported: input.frameRuntimeSupported,
        moduleUrl: input.moduleUrl,
      })
}

function useAppearanceMountKey(mountKey: string) {
  const appearance = useAppearanceName()
  const syntaxTheme = useSyntaxTheme()
  const appearancePreferences = useAppearancePreferencesRuntimeStore((state) => state.preferences)
  return JSON.stringify([mountKey, appearance, syntaxTheme.themeId, appearancePreferences])
}

/**
 * A frame shows once it has mounted: before its tokens arrive it has no colour scheme, and its
 * canvas would paint light under a dark page. One whose mount failed never mounts, so it takes no
 * space, and the banner above it says why.
 */
function frameDisplay(status: MountStatus) {
  if (status.kind === 'error') return { display: 'none' as const }
  return status.kind === 'loading' ? { visibility: 'hidden' as const } : {}
}

/** The iframe takes the frame's colour scheme, so the frame's canvas stays see-through. */
function frameStyle(input: {
  readonly appearance: string
  readonly autoHeight: number | null
  readonly status: MountStatus
}) {
  return {
    colorScheme: extensionFrameColorScheme(input.appearance),
    ...frameDisplay(input.status),
    ...(input.autoHeight === null ? {} : { height: `${input.autoHeight}px` }),
  }
}

function sameMountStatus(left: MountStatus, right: MountStatus) {
  if (left.kind !== right.kind) {
    return false
  }

  if (left.kind === 'error') {
    return right.kind === 'error' && left.message === right.message
  }

  return true
}

function MountStatusBanner({
  status,
  displayRoots,
}: {
  readonly status: MountStatus
  readonly displayRoots: readonly string[]
}) {
  if (status.kind === 'loading') {
    return (
      <div className="mb-3 flex items-center gap-2 text-xs text-text-tertiary">
        <RefreshCw className="size-3 animate-spin text-accent" />
        Mounting extension module...
      </div>
    )
  }

  if (status.kind === 'error') {
    return (
      <div role="alert" className="mb-3 flex items-start gap-2 text-xs text-error">
        <ShieldAlert className="mt-0.5 size-3 shrink-0" />
        <span>{formatDisplayPathsInText(status.message, displayRoots)}</span>
      </div>
    )
  }

  return null
}

export function ExtensionFederatedModuleHost({
  entry,
  autoHeight = false,
  className,
  chrome = 'card',
  fill = false,
  maxAutoHeight = DEFAULT_FRAME_AUTO_MAX_HEIGHT,
  minAutoHeight = DEFAULT_FRAME_AUTO_MIN_HEIGHT,
  onSurfaceAction,
  surfacePayload,
}: {
  readonly entry: ExtensionContributionRegistryEntry
  readonly autoHeight?: boolean
  readonly className?: string
  readonly chrome?: 'bare' | 'card'
  readonly fill?: boolean
  readonly maxAutoHeight?: number
  readonly minAutoHeight?: number
  readonly onSurfaceAction?: (actionId: string, payload?: JsonValue) => void
  readonly surfacePayload?: JsonValue
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const onSurfaceActionRef = useRef(onSurfaceAction)
  const mountEntryRef = useRef(entry)
  const frameId = useId()
  const [reportedHeight, setReportedHeight] = useState<ReportedFrameHeight | null>(null)
  const [reportedStatus, setReportedStatus] = useState<ReportedMountStatus | null>(null)
  const moduleUrl = createExtensionModuleUrl(entry)
  const frameRuntimeSupported = supportsExtensionFrameRuntime(entry)
  const surfacePayloadJson = federatedModuleSurfacePayloadJson(surfacePayload)
  const mountKey = useAppearanceMountKey(
    federatedModuleMountKey(entry, moduleUrl, surfacePayloadJson),
  )
  const appearance = useAppearanceName()
  const shouldAutoHeight = autoHeight && !fill
  const layout = hostLayout({ chrome, fill, shouldAutoHeight })
  const resolvedAutoHeight = clampFrameHeight({
    height: activeFrameHeight({ mountKey, reportedHeight }),
    minHeight: minAutoHeight,
    maxHeight: maxAutoHeight,
  })
  const status = statusFor({ frameRuntimeSupported, moduleUrl, mountKey, reportedStatus })

  useEffect(() => {
    onSurfaceActionRef.current = onSurfaceAction
  }, [onSurfaceAction])

  useEffect(() => {
    mountEntryRef.current = entry
  }, [entry])

  useEffect(() => {
    const mountEntry = mountEntryRef.current
    return mountExtensionFrame({
      entry: mountEntry,
      frame: frameRef.current,
      frameId,
      frameRuntimeSupported,
      getCurrentFrameWindow: () => frameRef.current?.contentWindow,
      moduleUrl,
      mountKey,
      onSurfaceAction: (actionId, payload) => onSurfaceActionRef.current?.(actionId, payload),
      ...(shouldAutoHeight ? { reportHeight: heightReporter(mountKey, setReportedHeight) } : {}),
      reportStatus: (status) => {
        setReportedStatus((previous) =>
          previous?.mountKey === status.mountKey && sameMountStatus(previous.status, status.status)
            ? previous
            : status,
        )
      },
      ...(surfacePayloadJson === undefined ? {} : { surfacePayloadJson }),
    })
  }, [frameId, frameRuntimeSupported, moduleUrl, mountKey, shouldAutoHeight, surfacePayloadJson])

  if (!supportsExtensionFrameRuntimeKind(entry)) {
    return (
      <div
        role="alert"
        className={cn(
          'rounded-md border border-error/25 bg-error/5 p-3 text-xs text-error',
          className,
        )}
      >
        Unsupported extension runtime.
      </div>
    )
  }

  if (!supportsExtensionExecutionPlacement(entry)) {
    return (
      <div
        role="alert"
        className={cn(
          'rounded-md border border-border/70 bg-bg-secondary/40 p-3 text-xs text-text-tertiary',
          className,
        )}
      >
        Unsupported extension execution placement.
      </div>
    )
  }

  return (
    <div className={cn(layout.containerLayout, layout.containerChrome, className)}>
      <MountStatusBanner status={status} displayRoots={entry.projectPaths} />
      <iframe
        className={layout.iframeClassName}
        data-extension-frame-id={frameId}
        ref={frameRef}
        referrerPolicy="no-referrer"
        sandbox={EXTENSION_FEDERATED_MODULE_IFRAME_SANDBOX}
        style={frameStyle({
          appearance,
          autoHeight: shouldAutoHeight ? resolvedAutoHeight : null,
          status,
        })}
        title={`Extension module: ${entry.title}`}
      />
    </div>
  )
}
