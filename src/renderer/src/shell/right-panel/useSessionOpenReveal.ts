import { match } from '@diegogbrisa/ts-match'
import { useEffect, useEffectEvent } from 'react'
import { useChatStore } from '@/features/chat/state'
import { useTerminalCommands } from '@/features/terminal'
import { isRightPanelSurfaceId, type RightPanelSurfaceId } from '@/shared/lib/right-panel-surfaces'
import { takeSessionOpenReveal } from '../session-open-reveal'

/**
 * Shows what a Session the pop-out gave back asked for (`session-open-reveal.ts`), once the main
 * window shows that Session and has read it: the Right panel model and the Terminal both follow
 * the loaded Session, and before then would open another owner's.
 */
export function useSessionOpenReveal(input: {
  readonly sessionKey: string | null
  readonly panelOpen: boolean
  readonly showSurface: (surface: RightPanelSurfaceId) => void
  readonly showRunningWorkers: () => void
  readonly togglePanel: () => void
}) {
  const loadedSessionId = useChatStore((state) => state.activeSession?.id ?? null)
  const terminal = useTerminalCommands()
  const ready = input.sessionKey !== null && String(loadedSessionId) === input.sessionKey
  const reveal = useEffectEvent((sessionKey: string) => {
    const request = takeSessionOpenReveal(sessionKey)
    if (request === null) return
    match(request)
      .with({ kind: 'surface' }, ({ surface }) => {
        if (isRightPanelSurfaceId(surface)) input.showSurface(surface)
      })
      .with({ kind: 'running-workers' }, () => input.showRunningWorkers())
      .with({ kind: 'panel' }, () => {
        if (!input.panelOpen) input.togglePanel()
      })
      .with({ kind: 'terminal' }, () => {
        if (!terminal.panelOpen) terminal.toggleTerminal()
      })
      // The turn and file were picked before the Session opened, with the diff panel in its query.
      .with({ kind: 'turn-diff' }, () => {})
      .exhaustive()
  })
  useEffect(() => {
    if (ready && input.sessionKey !== null) reveal(input.sessionKey)
  }, [ready, input.sessionKey])
}
