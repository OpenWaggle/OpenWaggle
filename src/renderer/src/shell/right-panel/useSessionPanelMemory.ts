import { useRouterState } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { RightPanelSurfaceId } from '@/shared/lib/right-panel-surfaces'
import { isExtensionRightPanelSurfaceId } from '@/shared/lib/right-panel-surfaces'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import { sessionRightPanelMemory, useRightPanelRailStore } from './right-panel-rail-store'
import type { RightPanelModel } from './useRightPanelModel'

/** How long a Session waits for a remembered surface that is still loading before giving up. */
const RESTORE_WAIT_MS = 3000

/**
 * Records what each Session's panel shows and restores a route-backed surface when the Session
 * is reopened. Workspace surfaces already restore themselves per owner.
 */
export function useSessionPanelMemory(input: {
  readonly model: RightPanelModel
  readonly routeFilePath: string | null
  readonly showSurface: (id: RightPanelSurfaceId) => void
}) {
  const { model, routeFilePath, showSurface } = input
  const routeSessionKey = useRouterState({
    select: (state) => {
      const [, segment, sessionId] = state.location.pathname.split('/')
      return segment === 'sessions' && sessionId ? sessionId : null
    },
  })
  // While navigation and the active Session disagree, claims belong to neither Session.
  const sessionKey =
    routeSessionKey === null || routeSessionKey === model.sessionKey ? model.sessionKey : null
  const { shown } = model
  const [restoredKey, setRestoredKey] = useState<string | null>(null)
  const memory = useRightPanelRailStore((state) =>
    sessionKey === null ? undefined : state.sessions[sessionKey],
  )
  const remembered =
    memory?.open === true && memory.surface !== undefined && memory.surface !== null
      ? model.surfaces.find((surface) => surface.id === memory.surface)
      : undefined
  // A remembered extension panel or Session Tree can need a moment to become available.
  const rememberedReady = remembered?.disabledReason === null
  // Extension panels are unknown until the registry answers; that wait has no time limit.
  const waitingForRegistry =
    memory?.surface !== undefined &&
    memory.surface !== null &&
    isExtensionRightPanelSurfaceId(memory.surface) &&
    !model.extensionRegistrySettled
  /** A Session whose open panel could not be restored keeps that memory until it shows one. */
  const keptMemory = useRef<string | null>(null)
  const restoreSession = useEffectEvent((key: string, show: boolean) => {
    if (restoredKey === key) return
    const nothingShown = useRightSidebarCoordinator.getState().activeClaim === null
    const remembered = sessionRightPanelMemory(key)
    if (show && nothingShown && remembered.surface !== null) showSurface(remembered.surface)
    keptMemory.current = !show && remembered.open ? key : null
    setRestoredKey(key)
  })

  useEffect(() => {
    if (sessionKey === null || waitingForRegistry) return
    const nothingToRestore = memory?.open !== true || memory.surface === null
    // Let the route and workspace claims of the newly selected Session settle first, and give a
    // remembered surface that is still loading a bounded wait before the Session's memory moves on.
    const ready = rememberedReady || nothingToRestore
    const timer = setTimeout(
      () => restoreSession(sessionKey, rememberedReady),
      ready ? 0 : RESTORE_WAIT_MS,
    )
    return () => clearTimeout(timer)
  }, [memory?.open, memory?.surface, rememberedReady, sessionKey, waitingForRegistry])

  useEffect(() => {
    if (sessionKey === null || restoredKey !== sessionKey) return
    // The guided action panel is not this Session's choice; it must not overwrite its memory.
    if (shown.kind === 'action-panel') return
    if (keptMemory.current === sessionKey) {
      if (!shown.open) return
      keptMemory.current = null
    }
    useRightPanelRailStore.getState().rememberSession(sessionKey, {
      open: shown.open,
      ...(shown.highlight !== null ? { surface: shown.highlight } : {}),
      ...(routeFilePath !== null ? { lastFilePath: routeFilePath } : {}),
      // Only a workspace side Terminal is shown without a rail icon to highlight.
      ...(shown.open ? { terminal: shown.kind === 'workspace' && shown.highlight === null } : {}),
    })
  }, [restoredKey, routeFilePath, sessionKey, shown.highlight, shown.kind, shown.open])
}
