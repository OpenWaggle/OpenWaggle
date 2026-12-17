import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeDesktopRelayHub } from '../../../application/desktop-relay'
import { bindHostDesktopUi } from '../../../host-shell/desktop-ui'
import { makeNodeHostDesktopUi } from '../../node-host/node-host-desktop-ui'
import { createPiMcpRuntimeInteractions } from '../mcp-client-interactions'

const PAGE = 'https://forms.example.com/complete?session=abc'

function elicitingContext() {
  const confirm = vi.fn<(title: string, message: string) => Promise<boolean>>(async () => true)
  const ctx = fromPartial<ExtensionContext>({ hasUI: true, ui: { confirm } })
  return { ctx, confirm }
}

function elicit(ctx: ExtensionContext) {
  return createPiMcpRuntimeInteractions(ctx).elicit({
    serverInstanceId: 'forms-instance',
    serverLabel: 'forms',
    request: { mode: 'url', url: PAGE, message: 'Finish the form' },
  })
}

describe('an MCP URL elicitation', () => {
  beforeEach(() => {
    bindHostDesktopUi(
      makeNodeHostDesktopUi({ writeStandardError: () => undefined, relay: makeDesktopRelayHub() }),
    )
  })

  // PR #640 review: a Host on Node only printed the page, and the person was told it had opened.
  it('hands the link to the person when a Host on Node has no desktop app to open it', async () => {
    const { ctx, confirm } = elicitingContext()

    await expect(elicit(ctx)).resolves.toEqual({ action: 'accept' })

    const [title, message] = confirm.mock.calls[1] ?? []
    expect(title).toBe('Open the MCP elicitation page')
    expect(message).toContain(`Open this link to continue: ${PAGE}`)
  })

  it('says the page opened when the Host opened it', async () => {
    bindHostDesktopUi({
      openExternal: () => Promise.resolve(),
      showItemInFolder: () => Promise.resolve(),
      openInExternalEditor: () => Promise.resolve(),
      openDesktopApp: () => Promise.resolve(),
      showNativeNotification: () => null,
      removeDeliveredNativeNotification: () => undefined,
    })
    const { ctx, confirm } = elicitingContext()

    await elicit(ctx)

    const [title, message] = confirm.mock.calls[1] ?? []
    expect(title).toBe('MCP elicitation opened')
    expect(message).not.toContain(PAGE)
  })
})
