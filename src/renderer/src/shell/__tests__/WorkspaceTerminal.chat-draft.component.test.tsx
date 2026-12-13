import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useTerminalStore } from '@/features/terminal'
import { WorkspaceTerminal } from '../WorkspaceTerminal'
import { DRAFT_OWNER, resetWorkspaceShellStores } from './workspace-shell.test-harness'

/*
 * Only the preload and the xterm terminal panel are replaced: the chat, preference and terminal
 * stores are the real ones.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({}),
}))
// xterm needs a canvas jsdom lacks; the panel shows which owner it would render.
vi.mock('@/features/terminal/components', () => ({
  TerminalPanel: ({ ownerKey }: { readonly ownerKey: string }) => <section>{ownerKey}</section>,
}))

function openProjectDraftTerminal() {
  useChatStore.getState().startDraftSession('/repo')
  useTerminalStore.getState().createTerminal(DRAFT_OWNER, '/repo')
  useTerminalStore.getState().setPanelOpen(DRAFT_OWNER, true)
}

describe('WorkspaceTerminal in a New chat draft', () => {
  beforeEach(() => resetWorkspaceShellStores())
  afterEach(() => resetWorkspaceShellStores())

  // The saved project ('/repo') can still name the project the person left while the chat route
  // clears it for a Chat (ADR 0076); a New chat draft has no folder until its first message.
  it("hides the previous project's draft terminal when a New chat draft starts", async () => {
    openProjectDraftTerminal()
    render(<WorkspaceTerminal />)
    expect(await screen.findByText(DRAFT_OWNER)).toBeInTheDocument()

    act(() => useChatStore.getState().startDraftChat())

    expect(screen.queryByText(DRAFT_OWNER)).not.toBeInTheDocument()
    expect(screen.getByTestId('workspace-terminal')).toHaveClass('h-0')
  })
})
