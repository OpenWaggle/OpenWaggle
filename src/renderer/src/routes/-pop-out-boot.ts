import type { SessionId } from '@shared/types/brand'
import type { createPopOutRouteGuard } from '@/features/session-pop-out/lib'
import type { ReactNode } from 'react'

/** What the router passes the root's `beforeLoad`. */
export type GuardedNavigation = Parameters<ReturnType<typeof createPopOutRouteGuard>>[0]

/** Fetches the pop-out's shell, which only the shell's index may name. */
export type LoadPopOutShell = () => Promise<(sessionId: SessionId, chat: ReactNode) => ReactNode>

/**
 * Loads a Session pop-out's page and its shell together. A chunk of its own that imports nothing
 * statically: the main window's entry, which imports this chunk, then carries no list of the
 * pop-out's chunks (`docs/specs/session-pop-out.md`, Performance). The page is one dynamic import,
 * so the pop-out's modules form as few chunks as they can.
 */
export async function bootPopOutWindow(sessionId: SessionId, loadShell: LoadPopOutShell) {
  const [page, shellElement] = await Promise.all([
    import('./-pop-out-root').then((root) => root.startPopOutPage(sessionId)),
    loadShell(),
  ])
  return { guard: page.guard, element: shellElement(sessionId, page.chat) }
}
