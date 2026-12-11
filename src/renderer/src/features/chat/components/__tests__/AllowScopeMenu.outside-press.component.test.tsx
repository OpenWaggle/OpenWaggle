import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

/*
 * The "Allow…" choices are a menu the user opened, so a press outside them only closes them, as for
 * every other menu (`useClickOutside`): a press on "Allow once" beside them closed them and also
 * allowed the request once.
 */
function actionStartRequest() {
  return {
    interactionId: 'auth-1',
    sessionId: SessionId('session-1'),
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
}

/** A whole mouse press, as Chromium dispatches it. */
function press(target: Element) {
  fireEvent.pointerDown(target)
  fireEvent.mouseDown(target)
  fireEvent.pointerUp(target)
  fireEvent.mouseUp(target)
  fireEvent.click(target, { detail: 1 })
}

function renderWithScopesOpen() {
  const onRespond = vi.fn(() => Promise.resolve())
  render(
    <AgentInteractionComposerPrompt
      interactions={[actionStartRequest()]}
      onRespond={onRespond}
      projectName="qa-proj"
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /Allow…/ }))
  expect(screen.getByRole('group', { name: 'Approval scope' })).toBeInTheDocument()
  return onRespond
}

describe('a press outside the Allow… choices', () => {
  it('only closes them: Allow once under the pointer is not pressed', () => {
    const onRespond = renderWithScopesOpen()

    press(screen.getByRole('button', { name: 'Allow once' }))

    expect(screen.queryByRole('group', { name: 'Approval scope' })).toBeNull()
    expect(onRespond).not.toHaveBeenCalled()
    press(screen.getByRole('button', { name: 'Allow once' }))
    expect(onRespond).toHaveBeenCalledOnce()
  })

  it('inside them is left alone', () => {
    renderWithScopesOpen()

    press(screen.getByRole('group', { name: 'Approval scope' }))

    expect(screen.getByRole('group', { name: 'Approval scope' })).toBeInTheDocument()
  })
})
