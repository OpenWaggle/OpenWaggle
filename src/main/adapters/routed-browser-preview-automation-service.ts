import { Effect } from 'effect'
import type { BrowserPreviewAutomationServiceShape } from '../ports/browser-preview-automation-service'

export interface RoutedBrowserPreviewAutomationInput {
  /** Whether a desktop app is connected now (`DesktopServiceBroker.desktopAttached`). */
  readonly desktopAttached: () => boolean
  /** The desktop app's browser, reached through the desktop broker. */
  readonly desktop: BrowserPreviewAutomationServiceShape
  /** The Session Host's own headless browser. */
  readonly headless: BrowserPreviewAutomationServiceShape
}

/**
 * The Session Host's browser for the agent's tools (ADR 0085): the desktop app's browser while an
 * app is connected, as before, so a person sees and shares the tab; the Host's headless browser
 * otherwise. Each call decides when it runs, so a Run keeps working across an app that comes and
 * goes, each browser keeping its own tabs.
 */
export function makeRoutedBrowserPreviewAutomationService(
  input: RoutedBrowserPreviewAutomationInput,
) {
  const browser = () => (input.desktopAttached() ? input.desktop : input.headless)
  const shape: BrowserPreviewAutomationServiceShape = {
    status: (scope, target) => Effect.suspend(() => browser().status(scope, target)),
    open: (scope, open) => Effect.suspend(() => browser().open(scope, open)),
    navigate: (scope, navigate) => Effect.suspend(() => browser().navigate(scope, navigate)),
    resize: (scope, resize) => Effect.suspend(() => browser().resize(scope, resize)),
    setAppearance: (scope, appearance) =>
      Effect.suspend(() => browser().setAppearance(scope, appearance)),
    snapshot: (scope, target) => Effect.suspend(() => browser().snapshot(scope, target)),
    click: (scope, click) => Effect.suspend(() => browser().click(scope, click)),
    type: (scope, text) => Effect.suspend(() => browser().type(scope, text)),
    press: (scope, press) => Effect.suspend(() => browser().press(scope, press)),
    scroll: (scope, scroll) => Effect.suspend(() => browser().scroll(scope, scroll)),
    evaluate: (scope, evaluate) => Effect.suspend(() => browser().evaluate(scope, evaluate)),
    waitFor: (scope, wait) => Effect.suspend(() => browser().waitFor(scope, wait)),
    startRecording: (scope, target) =>
      Effect.suspend(() => browser().startRecording(scope, target)),
    stopRecording: (scope, target) => Effect.suspend(() => browser().stopRecording(scope, target)),
  }
  return shape
}
