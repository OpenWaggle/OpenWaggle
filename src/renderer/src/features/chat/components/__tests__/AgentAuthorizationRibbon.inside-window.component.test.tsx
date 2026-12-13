import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  boxOutsideWindow,
  type FakePanelLayout,
  installFakePanelLayout,
  setWindowSize,
} from '@/test-utils/fake-panel-layout'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

const ACTION_HASH = 'd8afc12048ebefafcabf82f38bdc6ec5e8955ecfc31986a85c161054dc3eb4a8'

function actionStartRequest() {
  return {
    interactionId: 'auth-1',
    sessionId: SessionId('session-1'),
    runId: 'run-1',
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: 1,
    title: 'Allow action start?',
    message: `Session workspace: .\n${ACTION_HASH}`,
    purpose: 'authorization',
    scopeKey: {
      requester: 'Project Actions',
      requesterId: 'openwaggle:project-actions',
      capability: 'actions.execute',
      resource: ACTION_HASH,
    },
  } satisfies AgentLoopInteraction
}

const ALLOW_BOX = { left: 197, top: 183, width: 92, height: 32 }

// Hidden QA, 420 × 400 at 125%: a project action's "Allow…" choices name its hash, and the list
// ran from the button's right edge to 298px past the window's left edge.
describe('the scopes behind Allow… in a 420px window', () => {
  let layout: FakePanelLayout
  beforeEach(() => {
    layout = installFakePanelLayout()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    setWindowSize(1024, 768)
  })

  function openScopes() {
    render(
      <AgentInteractionComposerPrompt
        interactions={[actionStartRequest()]}
        onRespond={() => Promise.resolve()}
        projectName="qa-proj"
      />,
    )
    const allow = screen.getByRole('button', { name: /Allow…/ })
    layout.place(allow, ALLOW_BOX)
    fireEvent.click(allow)
    return screen.getByRole('group', { name: 'Approval scope' })
  }

  it('stay inside the window, their long choice wrapping', () => {
    setWindowSize(420, 400)
    layout.sizePanels((panel) => panel.tagName === 'FIELDSET', { width: 400, height: 120 })

    const scopes = openScopes()

    expect(boxOutsideWindow(scopes)).toBeNull()
    expect(scopes).toHaveClass('min-w-0')
    expect(screen.getByRole('button', { name: /Always allow/ })).toHaveClass('wrap-anywhere')
  })

  // In the top layer, so a short chat's dock does not clip them.
  it('end at the right edge of the Allow button when they fit', () => {
    setWindowSize(1200, 800)
    const width = 180
    layout.sizePanels((panel) => panel.tagName === 'FIELDSET', { width, height: 120 })

    const scopes = openScopes()

    expect(boxOutsideWindow(scopes)).toBeNull()
    expect(scopes.style.left).toBe(`${String(ALLOW_BOX.left + ALLOW_BOX.width - width)}px`)
  })

  // At 420 × 600 with touch, the last choice was 6px from Allow… and 7px from Continue without,
  // whose 40px hit areas reach toward it.
  it('keep 12px from the button with a coarse pointer', () => {
    setWindowSize(1200, 800)
    const height = 120
    layout.sizePanels((panel) => panel.tagName === 'FIELDSET', { width: 180, height })
    vi.stubGlobal('matchMedia', (query: string) =>
      fromPartial<MediaQueryList>({ matches: query === '(pointer: coarse)', media: query }),
    )

    const scopes = openScopes()

    // Above the button, as with a mouse, 12px from it rather than 4px.
    expect(scopes.style.top).toBe(`${String(ALLOW_BOX.top - height - 12)}px`)
  })
})

// A queued message arriving above the card moves the Allow button without a scroll or a resize of
// the button itself.
describe('the scopes behind Allow… when the card moves', () => {
  const observed: { readonly targets: Element[]; readonly callback: ResizeObserverCallback }[] = []
  let layout: FakePanelLayout
  beforeEach(() => {
    layout = installFakePanelLayout()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly targets: Element[] = []
        constructor(callback: ResizeObserverCallback) {
          observed.push({ targets: this.targets, callback })
        }
        observe(target: Element) {
          this.targets.push(target)
        }
        disconnect() {}
      },
    )
  })
  afterEach(() => {
    observed.length = 0
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    setWindowSize(1024, 768)
  })

  it('follow the button when an ancestor of the card changes size', () => {
    setWindowSize(1200, 800)
    layout.sizePanels((panel) => panel.tagName === 'FIELDSET', { width: 180, height: 120 })
    const { container } = render(
      <div data-testid="dock">
        <AgentInteractionComposerPrompt
          interactions={[actionStartRequest()]}
          onRespond={() => Promise.resolve()}
          projectName="qa-proj"
        />
      </div>,
    )
    const allow = screen.getByRole('button', { name: /Allow…/ })
    layout.place(allow, ALLOW_BOX)
    fireEvent.click(allow)
    const scopes = screen.getByRole('group', { name: 'Approval scope' })
    const before = scopes.style.top

    const moved = ALLOW_BOX.top - 60
    layout.place(allow, { ...ALLOW_BOX, top: moved })
    const dock = container.querySelector('[data-testid="dock"]')
    for (const { targets, callback } of observed) {
      if (dock && targets.includes(dock)) callback([], fromPartial<ResizeObserver>({}))
    }

    expect(scopes.style.top).not.toBe(before)
    expect(scopes.style.top).toBe(`${String(moved + ALLOW_BOX.height + 4)}px`)
  })
})
