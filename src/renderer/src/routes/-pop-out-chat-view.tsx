import type { SessionId } from '@shared/types/brand'
import { useRouterState } from '@tanstack/react-router'
import { ChatPanelContent } from '@/features/chat/components'
import { useChatPanelSections } from '@/features/chat/hooks'
import { closeGoneSessionPopOut } from '@/features/session-pop-out/lib'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import { useChatRouteEffects } from './-chat-route-effects'
import { useChatSessionSidebarActions } from './-chat-route-surface'

function searchString(search: object | undefined, key: string) {
  const value: unknown = search === undefined ? undefined : Reflect.get(search, key)
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * The branch and node the pop-out shows. Read from the location the router last finished loading:
 * a navigation the pop-out cancels is pending for a moment, and its location never reaches here.
 */
function useShownTreePosition() {
  const branchId = useRouterState({
    select: (state) => searchString(state.resolvedLocation?.search, 'branch'),
  })
  const nodeId = useRouterState({
    select: (state) => searchString(state.resolvedLocation?.search, 'node'),
  })
  return { branchId, nodeId }
}

/**
 * The pop-out's chat (`docs/specs/session-pop-out.md`): the main window's chat panel for the
 * Session the window role names. Its panel callbacks navigate as the main window's do; the
 * pop-out's route guard turns each into a return of the Session with that panel open.
 */
export function PopOutChatView({ sessionId }: { readonly sessionId: SessionId }) {
  const sections = useChatPanelSections()
  const position = useShownTreePosition()
  const actions = useChatSessionSidebarActions(sessionId)
  useChatRouteEffects({
    branchId: position.branchId,
    diffOpen: false,
    nodeId: position.nodeId,
    sessionId,
    onRouteSessionMissing: closeGoneSessionPopOut,
  })
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
      data-chat-route-session-id={sessionId}
    >
      <PanelErrorBoundary name="Chat" className="flex min-w-0 flex-1 overflow-hidden">
        <ChatPanelContent
          sections={sections}
          rightSidebarOpen={false}
          onOpenDiff={() => actions.onDiffOpenChange(true)}
          onOpenChangeRequest={(url) => actions.onChangeRequestOpenChange(true, url)}
          onOpenResources={(target) => actions.onResourcesTargetChange(target)}
          onOpenSessionTree={() => actions.onSessionTreeOpenChange(true)}
          onOpenExtensionSidePanel={(target) =>
            actions.onExtensionSidePanelOpenChange(true, target)
          }
          onOpenWorkspaceFile={(path, line) =>
            actions.onWorkspaceFileOpenChange(true, {
              path,
              ...(line === undefined ? {} : { line }),
            })
          }
        />
      </PanelErrorBoundary>
    </div>
  )
}
