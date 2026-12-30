import type { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReference } from '@shared/types/inline-visualization'
import type { JsonValue } from '@shared/types/json'
import { Maximize2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { VisualizationReportingSessionReader } from '../state/inline-visualization-outcome-reporter'
import {
  clearInlineVisualizationState,
  reportInlineVisualizationState,
  retainInlineVisualizationState,
} from '../state/inline-visualization-state'
import { useVisualizationCheckStatus } from '../state/visualization-check-status-store'
import { InlineVisualizationCheckStatus } from './InlineVisualizationCheckStatus'
import {
  InlineVisualizationContent,
  type InlineVisualizationRecovery,
  InlineVisualizationUnresponsiveBar,
} from './InlineVisualizationContent'
import { useInlineVisualizationFocusLayer } from './use-inline-visualization-focus-layer'
import { useInlineVisualizationFrame } from './use-inline-visualization-frame'
import { useInlineVisualizationMountDiagnostics } from './use-inline-visualization-mount-diagnostics'
import { useInlineVisualizationModal } from './use-inline-visualization-modal'
import {
  useInlineVisualizationEngagement,
  useInlineVisualizationPin,
} from './use-inline-visualization-pin'
import { useInlineVisualizationRecovery } from './use-inline-visualization-recovery'
import { useInlineVisualizationRegistration } from './use-inline-visualization-registration'

function VisualizationToolbar({
  expanded,
  buttonRef,
  onToggle,
}: {
  readonly expanded: boolean
  readonly buttonRef: React.RefObject<HTMLButtonElement | null>
  readonly onToggle: () => void
}) {
  const label = expanded ? 'Close expanded visualization' : 'Expand visualization'
  return (
    <div className="sticky top-0 z-10 flex justify-end border-b border-border bg-bg-secondary/95 p-1 backdrop-blur">
      <Button
        ref={buttonRef}
        variant="unstyled"
        type="button"
        aria-label={label}
        title={label}
        className="flex size-11 shrink-0 items-center justify-center rounded-md p-0 text-text-tertiary hover:bg-bg-hover hover:text-text-primary"
        onClick={onToggle}
      >
        {expanded ? <X className="size-4" /> : <Maximize2 className="size-4" />}
      </Button>
    </div>
  )
}

function VisualizationSurface({
  expanded,
  mode,
  sectionRef,
  title,
  sourcePath,
  onDismiss,
  children,
}: {
  readonly expanded: boolean
  readonly mode: InlineVisualizationReference['mode']
  readonly sectionRef: React.RefObject<HTMLElement | null>
  readonly title: string
  readonly sourcePath: string
  readonly onDismiss: () => void
  readonly children: React.ReactNode
}) {
  const accessibilityProps = expanded
    ? ({} as const)
    : ({ role: 'region', 'aria-label': title } as const)
  const dialogAccessibilityProps = expanded
    ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': title } as const)
    : ({} as const)
  return (
    <section
      ref={sectionRef}
      {...accessibilityProps}
      data-visualization-path={sourcePath}
      data-visualization-focus-layer={expanded ? 'true' : undefined}
      className={cn(
        'inline-visualization-surface overflow-hidden bg-bg-secondary p-0 text-text-primary',
        !expanded && 'relative left-1/2 mx-0 my-3 -translate-x-1/2 rounded-lg border border-border',
        !expanded && mode === 'wide' && 'inline-visualization-wide',
        expanded &&
          'inline-visualization-expanded fixed inset-0 z-[80] m-0 flex h-dvh w-screen max-w-none items-center justify-center overflow-hidden rounded-none border-0 p-3 sm:p-6',
      )}
    >
      {expanded ? (
        <Button
          variant="unstyled"
          type="button"
          aria-label="Dismiss expanded visualization"
          tabIndex={-1}
          className="inline-visualization-backdrop absolute inset-0 z-0 cursor-default bg-bg/60 backdrop-blur-[2px]"
          onClick={onDismiss}
        />
      ) : null}
      <div
        {...dialogAccessibilityProps}
        data-visualization-dialog={expanded ? 'true' : undefined}
        className={cn(
          !expanded && 'contents',
          expanded &&
            'inline-visualization-dialog relative z-10 flex flex-col overflow-auto rounded-xl border border-border bg-bg shadow-2xl',
          expanded && mode === 'wide' && 'inline-visualization-dialog-wide',
        )}
      >
        {children}
      </div>
    </section>
  )
}

interface InlineVisualizationProps {
  readonly sessionId: SessionId
  readonly interactionSessionId: SessionId | null
  readonly reference: InlineVisualizationReference
  readonly readSession?: VisualizationReportingSessionReader
}

/** What the fallback card offers when the visualization cannot be shown, or null when it can. */
function recoveryOf(
  reason: string | null,
  hasSavedState: boolean,
  restart: (fresh: boolean) => void,
) {
  if (reason === null) return null
  return {
    reason,
    hasSavedState,
    onRetry: () => {
      restart(false)
    },
    onStartFresh: () => {
      restart(true)
    },
  } satisfies InlineVisualizationRecovery
}

export function InlineVisualization({
  sessionId,
  interactionSessionId,
  reference,
  readSession,
}: InlineVisualizationProps) {
  const title = reference.title ?? 'Interactive visualization'
  const sectionRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const [stateInstanceId] = useState(() => crypto.randomUUID())
  const stateScope = `${interactionSessionId ?? ''}\u0000${reference.path}\u0000${title}`
  const checkStatus = useVisualizationCheckStatus(interactionSessionId, reference.path)
  const { expanded, expand, dismiss } = useInlineVisualizationFocusLayer(sectionRef)
  const { pinned, pin, unpin } = useInlineVisualizationPin(stateInstanceId)
  const { registration, registrationError, releaseRegistration, retryRegistration } =
    useInlineVisualizationRegistration({
      sectionRef,
      sessionId,
      sourcePath: reference.path,
      pinned,
    })
  const handleStateChange = useCallback(
    (state: JsonValue | null) => {
      retainInlineVisualizationState(sessionId, reference.path, state)
      clearInlineVisualizationState(stateInstanceId)
      if (state === null || interactionSessionId === null) return
      reportInlineVisualizationState({
        instanceId: stateInstanceId,
        sessionId: interactionSessionId,
        sourcePath: reference.path,
        title,
        state,
      })
    },
    [interactionSessionId, reference.path, sessionId, stateInstanceId, title],
  )
  const { hasSavedState, handleUnavailable, prepareRestart } = useInlineVisualizationRecovery({
    sessionId,
    sourcePath: reference.path,
    instanceId: stateInstanceId,
    registrationFailed: registrationError !== null,
    unpin,
    releaseRegistration,
  })
  const { frameRef, height, errorReason, unresponsive, handleLoad, reset } =
    useInlineVisualizationFrame({
      interactionSessionId,
      frameUrl: registration?.frameUrl ?? null,
      registrationId: registration?.registrationId ?? null,
      instanceId: stateInstanceId,
      onDismiss: dismiss,
      onUnavailable: handleUnavailable,
      onStateChange: handleStateChange,
    })

  useInlineVisualizationMountDiagnostics({
    instanceId: stateInstanceId,
    sessionId,
    sourcePath: reference.path,
    registrationFailed: registrationError !== null,
    ...(readSession ? { readSession } : {}),
  })

  useEffect(() => {
    if (stateScope.length > 0) clearInlineVisualizationState(stateInstanceId)
    return () => clearInlineVisualizationState(stateInstanceId)
  }, [stateInstanceId, stateScope])

  useInlineVisualizationEngagement({
    frameRegistered: registration !== null,
    frameRef,
    onEngage: pin,
  })

  useInlineVisualizationModal({ expanded, sectionRef, closeButtonRef, onDismiss: dismiss })

  const restart = (fresh: boolean) => {
    prepareRestart(fresh)
    reset()
    retryRegistration()
  }
  const unavailableReason = errorReason ?? (registrationError ? 'read-failed' : null)

  return (
    <VisualizationSurface
      expanded={expanded}
      mode={reference.mode}
      sectionRef={sectionRef}
      title={title}
      sourcePath={reference.path}
      onDismiss={dismiss}
    >
      {reference.mode === 'wide' ? (
        <VisualizationToolbar
          expanded={expanded}
          buttonRef={closeButtonRef}
          onToggle={expanded ? dismiss : expand}
        />
      ) : null}
      <InlineVisualizationCheckStatus status={checkStatus} />
      <InlineVisualizationContent
        registration={registration}
        recovery={recoveryOf(unavailableReason, hasSavedState, restart)}
        frameRef={frameRef}
        title={title}
        mode={reference.mode}
        height={height}
        onLoad={handleLoad}
      />
      {unavailableReason === null && unresponsive ? (
        <InlineVisualizationUnresponsiveBar
          hasSavedState={hasSavedState}
          onReload={() => {
            restart(false)
          }}
          onStartFresh={() => {
            restart(true)
          }}
        />
      ) : null}
    </VisualizationSurface>
  )
}
