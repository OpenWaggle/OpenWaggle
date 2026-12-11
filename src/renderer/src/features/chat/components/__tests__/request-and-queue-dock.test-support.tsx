import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import type { SessionFollowUpQueueItem } from '@/features/chat/hooks'
import { QueuedMessages } from '@/features/composer/components'
import { createDockedCards, DockedCardsContext } from '@/shared/hooks/docked-cards'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

/*
 * A small chat's dock as `ChatComposerDock` holds it, with a request and the queue under it. Each
 * test file mocks `useSessionFollowUpQueue` for the queue's messages.
 */

export const SESSION = SessionId('session-a')

/** An Authorization request, which arrives opened, and shows as its line once hidden or yielded. */
export const REQUEST = {
  interactionId: 'auth-1',
  sessionId: SESSION,
  runId: 'run-1',
  kind: 'confirm',
  source: 'pi-ui',
  createdAt: 1,
  title: 'Allow action start?',
  message: 'Session workspace: .',
  purpose: 'authorization',
  scopeKey: {
    requester: 'Project Actions',
    requesterId: 'openwaggle:project-actions',
    capability: 'actions.execute',
    resource: 'action-1',
  },
} satisfies AgentLoopInteraction

export function queued(id: string) {
  const item: SessionFollowUpQueueItem = {
    id,
    text: `${id} message`,
    attachmentCount: 0,
    createdAt: 1,
    deliveryState: 'pending',
    attachments: [],
    editable: true,
  }
  return item
}

/** Gives an element the box the app measured: jsdom lays nothing out. */
export function place(element: Element, top: number, height: number) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 300, height))
}

/**
 * A short chat's dock as `ChatComposerDock` holds it, 120px high and scrolled to its end, with
 * `interaction` above the queue. What it returns reads the dock's scroll, and `rerender` renders it
 * again with the queue as it is now.
 */
export function renderShortDock(interaction: AgentLoopInteraction = REQUEST) {
  const view = render(shortDock(true, interaction))
  const dock = screen.getByTestId('dock')
  let scrollTop = 0
  Object.defineProperty(dock, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
    },
  })
  place(dock, 0, 120)
  return Object.assign(() => scrollTop, {
    rerender: (short = true) => view.rerender(shortDock(short, interaction)),
  })
}

function shortDock(short: boolean, interaction: AgentLoopInteraction) {
  return (
    <ChatSurfaceSizeContext value={{ narrow: true, short }}>
      <DockedCardsContext value={createDockedCards()}>
        <div style={{ overflowY: 'auto' }} data-testid="dock">
          <div>
            <AgentInteractionComposerPrompt
              interactions={[interaction]}
              onRespond={() => Promise.resolve()}
              projectName="qa-proj"
            />
            <QueuedMessages sessionId={SESSION} onSteer={vi.fn()} isStreaming onToast={vi.fn()} />
          </div>
        </div>
      </DockedCardsContext>
    </ChatSurfaceSizeContext>
  )
}

export const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/** The dock `dockHeight` px high, each pinned row and the queue `rowHeight` px, at 16px a rem. */
export function layOutDock(dockHeight: number, rowHeight: number) {
  document.documentElement.style.fontSize = '16px'
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function height(
    this: HTMLElement,
  ) {
    return this.getAttribute('data-testid') === 'dock' ? dockHeight : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(rowHeight)
}
