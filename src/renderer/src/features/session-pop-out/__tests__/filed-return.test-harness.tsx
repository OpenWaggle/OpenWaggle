import type { ReturnedSessionDrafts } from '@shared/types/session-pop-out'
import type { ReactNode } from 'react'
import { useChatStore } from '@/features/chat/state'
import { PopOutSessionButton } from '../components/PopOutSessionButton'
import { useMainWindowSessionPopOut } from '../hooks/useSessionPopOutGuards'
import { guardMainWindowNavigation } from '../lib/main-window-guards'
import {
  POPPED_OUT,
  renderWindowRouter,
  StoreComposer,
} from './session-pop-out-router.test-harness'

/** What a closed pop-out of `POPPED_OUT` gave back, as the main process names it. */
export function returnedText(input: string, returnId: number) {
  const returned: ReturnedSessionDrafts = {
    sessionId: POPPED_OUT,
    returnId,
    handover: {
      drafts: [{ position: 'main', projectPath: null, input, attachments: [], wagglePreset: null }],
      editedPending: false,
      previews: [],
    },
  }
  return returned
}

function MainWindowShell({ outlet }: { readonly outlet: ReactNode }) {
  useMainWindowSessionPopOut()
  const active = useChatStore((state) => state.activeSessionId)
  return (
    <>
      <PopOutSessionButton sessionId={active} />
      <StoreComposer />
      {outlet}
    </>
  )
}

/** The main window showing `POPPED_OUT`, with its Pop out button, as it starts. */
export function renderMainWindowOnSession() {
  return renderWindowRouter({
    initialPath: `/sessions/${POPPED_OUT}`,
    beforeLoad: guardMainWindowNavigation,
    shell: (outlet) => <MainWindowShell outlet={outlet} />,
  })
}
