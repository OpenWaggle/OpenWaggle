import { SessionId } from '@shared/types/brand'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AgentInteractionEvent } from '../../lib/types-chat-row'
import { AgentNotificationStack } from '../AgentNotificationStack'

/*
 * A roomy chat shows the notices behind the front one smaller, at 0.9 and 0.8. With touch every
 * chat button has a 40px area, and at 0.9 the second notice's Dismiss had 36px on screen (the
 * layout check). Each notice drawn smaller hands its scale to its buttons' areas (`globals.css`
 * divides the 40px by it).
 */
function errorNotice(id: string, timestamp: number) {
  return {
    type: 'agent_interaction_request',
    interaction: {
      interactionId: id,
      sessionId: SessionId('session-1'),
      runId: 'run-1',
      kind: 'notify',
      source: 'pi-ui',
      createdAt: 1,
      message: `notice ${id}`,
      level: 'error',
    },
    timestamp,
  } satisfies AgentInteractionEvent
}

function cardOf(message: string) {
  const stack = screen.getByLabelText('Agent notifications')
  const card = within(stack).getByText(message).closest('.origin-top')
  if (!(card instanceof HTMLElement)) throw new Error(`no card for ${message}`)
  return card
}

describe('the touch areas of the notices behind the front one', () => {
  it('give each notice drawn smaller its scale for its buttons, and the front one none', () => {
    render(
      <AgentNotificationStack
        events={[errorNotice('a', 3), errorNotice('b', 2), errorNotice('c', 1)]}
      />,
    )

    expect(cardOf('notice a').style.getPropertyValue('--hit-area-scale')).toBe('')
    expect(cardOf('notice b').style.getPropertyValue('--hit-area-scale')).toBe('0.9')
    expect(cardOf('notice b').style.transform).toContain('scale(0.9)')
    expect(cardOf('notice c').style.getPropertyValue('--hit-area-scale')).toBe('0.8')
  })
})
