import { Effect } from 'effect'
import type { BrowserPreviewAutomationServiceShape } from '../ports/browser-preview-automation-service'

export interface RoutedBrowserPreviewAutomationInput {
  /** Whether a desktop app is connected now (`DesktopServiceBroker.desktopAttached`). */
  readonly desktopAttached: () => boolean
  /** The desktop app's browser, reached through the desktop broker. */
  readonly desktop: BrowserPreviewAutomationServiceShape
  /**
   * The Session Host's own headless browser, which loads on the first call that needs it
   * (host-browser-module.ts), so a Host that never runs it never reads its code.
   */
  readonly headless: Effect.Effect<BrowserPreviewAutomationServiceShape, Error>
}

/**
 * The Session Host's browser for the agent's tools (ADR 0092): the desktop app's browser while an
 * app is connected, as before, so a person sees and shares the tab; the Host's headless browser
 * otherwise. Each call decides when it runs, so a Run keeps working across an app that comes and
 * goes, each browser keeping its own tabs.
 */
export function makeRoutedBrowserPreviewAutomationService(
  input: RoutedBrowserPreviewAutomationInput,
) {
  const onBrowser = <A>(
    run: (browser: BrowserPreviewAutomationServiceShape) => Effect.Effect<A, Error>,
  ) =>
    Effect.suspend(() =>
      input.desktopAttached() ? run(input.desktop) : Effect.flatMap(input.headless, run),
    )
  const shape: BrowserPreviewAutomationServiceShape = {
    status: (scope, target) => onBrowser((browser) => browser.status(scope, target)),
    open: (scope, open) => onBrowser((browser) => browser.open(scope, open)),
    navigate: (scope, navigate) => onBrowser((browser) => browser.navigate(scope, navigate)),
    resize: (scope, resize) => onBrowser((browser) => browser.resize(scope, resize)),
    setAppearance: (scope, appearance) =>
      onBrowser((browser) => browser.setAppearance(scope, appearance)),
    snapshot: (scope, target) => onBrowser((browser) => browser.snapshot(scope, target)),
    click: (scope, click) => onBrowser((browser) => browser.click(scope, click)),
    type: (scope, text) => onBrowser((browser) => browser.type(scope, text)),
    press: (scope, press) => onBrowser((browser) => browser.press(scope, press)),
    scroll: (scope, scroll) => onBrowser((browser) => browser.scroll(scope, scroll)),
    evaluate: (scope, evaluate) => onBrowser((browser) => browser.evaluate(scope, evaluate)),
    waitFor: (scope, wait) => onBrowser((browser) => browser.waitFor(scope, wait)),
    startRecording: (scope, target) =>
      onBrowser((browser) => browser.startRecording(scope, target)),
    stopRecording: (scope, target) => onBrowser((browser) => browser.stopRecording(scope, target)),
  }
  return shape
}
