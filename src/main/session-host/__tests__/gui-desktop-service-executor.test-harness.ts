import { SessionId } from '@shared/types/brand'
import type {
  DesktopCommandEnvelope,
  DesktopFenceRecord,
  DesktopMutationScope,
  DesktopServiceCommand,
} from '@shared/types/desktop-service'
import { fromPartial } from '@total-typescript/shoehorn'
import { Effect } from 'effect'
import { vi } from 'vitest'
import type { BrowserPreviewAutomationServiceShape } from '../../ports/browser-preview-automation-service'
import { makeGuiDesktopServiceExecutor } from '../gui-desktop-service-executor'

export const browserStatus = {
  available: false,
  visible: false,
  tabId: null,
  url: null,
  title: null,
  loading: false,
  viewport: null,
  appearance: null,
}
export const browserCommand = {
  service: 'browser' as const,
  operation: 'status' as const,
  scope: { sessionId: SessionId('session-one'), workingPath: '/repo/worktree' },
  input: {},
}
export const browserClickCommand = {
  ...browserCommand,
  operation: 'click' as const,
  input: { locator: 'role=button[name="Save"]' },
}
export const activeFence: DesktopFenceRecord = {
  token: 'fence-one',
  hostInstanceId: 'host-one',
  scope: { kind: 'owner', ownerKey: 'session-one' },
  state: 'active',
}

export function envelope(
  command: DesktopServiceCommand = browserCommand,
  commandId = 'command-one',
) {
  return {
    commandId,
    leaseId: 'lease-one',
    deadline: Date.now() + 60_000,
    command,
  } satisfies DesktopCommandEnvelope
}

export function executorHarness(
  options: {
    readonly acquireGate?: Effect.Effect<void, Error>
    readonly browser?: Partial<BrowserPreviewAutomationServiceShape>
    readonly releaseBrowser?: () => void
    readonly registeredOwnerKey?: string
  } = {},
) {
  const nativeActive = new Set<string>()
  const nativeEvents: string[] = []
  // The window's native fence is its browser fence; terminals are fenced in the Host (ADR 0079).
  const acquireBrowserMutationFence = async (scope: DesktopMutationScope) => {
    await Effect.runPromise(options.acquireGate ?? Effect.void)
    const key = JSON.stringify(scope)
    nativeEvents.push(`acquire:${key}`)
    nativeActive.add(key)
    return () => {
      nativeEvents.push(`release:${key}`)
      nativeActive.delete(key)
      options.releaseBrowser?.()
    }
  }
  const status = vi.fn(() => Effect.succeed(browserStatus))
  const browser: BrowserPreviewAutomationServiceShape = fromPartial({ status, ...options.browser })
  const deleteBrowserOwner = vi.fn(async () => undefined)
  const inspectBrowserOwner = vi.fn((ownerKey: string) => ({
    registered: ownerKey === options.registeredOwnerKey,
    previews: 0,
  }))
  const executor = makeGuiDesktopServiceExecutor({
    browser,
    deleteBrowserOwner,
    inspectBrowserOwner,
    acquireBrowserMutationFence,
  })
  return {
    executor,
    nativeActive,
    nativeEvents,
    browser,
    status,
    deleteBrowserOwner,
    inspectBrowserOwner,
  }
}
