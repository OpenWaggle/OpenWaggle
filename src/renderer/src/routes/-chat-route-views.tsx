import { useParams, useSearch } from '@tanstack/react-router'
import type { ComponentProps } from 'react'
import { ChatRouteSurface } from './-chat-route-surface'
import { useChatSessionSidebarActions } from './-chat-route-surface-actions'
import { chatRightSidebarFromSearch } from './-right-sidebar-panel'

// The route component is already its own lazy chunk (TanStack `autoCodeSplitting`), so the
// chat surface is imported statically here. A nested `lazy()` added a third chunk round trip
// after the shell had rendered, and a committed Suspense fallback that React then held for its
// 300 ms fallback throttle before revealing the chat (renderer-load B1).
type ChatRouteSurfaceInput = ComponentProps<typeof ChatRouteSurface>

export function ChatSessionRouteView() {
  const { sessionId } = useParams({ from: '/sessions/$sessionId' })
  const search = useSearch({ from: '/sessions/$sessionId' })
  const rightSidebarActions = useChatSessionSidebarActions(sessionId)

  const rightSidebar = chatRightSidebarFromSearch(
    search,
    sessionId,
  ) satisfies ChatRouteSurfaceInput['rightSidebar']

  return (
    <ChatRouteSurface
      workspace={{ branchId: search.branch ?? null, nodeId: search.node ?? null, sessionId }}
      rightSidebar={rightSidebar}
      rightSidebarActions={rightSidebarActions}
    />
  )
}
