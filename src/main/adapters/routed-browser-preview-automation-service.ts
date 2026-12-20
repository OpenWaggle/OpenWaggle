import { Effect } from 'effect'
import type {
  BrowserPreviewAutomationScope,
  BrowserPreviewAutomationServiceShape,
} from '../ports/browser-preview-automation-service'

export interface RoutedBrowserPreviewAutomationInput {
  /** Whether a desktop app is connected now (`DesktopServiceBroker.desktopAttached`). */
  readonly desktopAttached: () => boolean
  /**
   * Whether the connected app has a window for the Session's Browser preview: the Session is open
   * there, or the app keeps it for a Run or tabs (the `inspectOwner` command). A Session the app
   * never opened, such as a Run from `openwaggle run` or a Worker nobody looked at, has none.
   */
  readonly desktopHasSession: (
    scope: BrowserPreviewAutomationScope,
  ) => Effect.Effect<boolean, Error>
  /** The desktop app's browser, reached through the desktop broker. */
  readonly desktop: BrowserPreviewAutomationServiceShape
  /**
   * The Session Host's own headless browser, which loads on the first call that needs it
   * (host-browser-module.ts), so a Host that never runs it never reads its code.
   */
  readonly headless: Effect.Effect<BrowserPreviewAutomationServiceShape, Error>
}

/**
 * The Session Host's browser for the agent's tools (ADR 0093): the desktop app's browser while an
 * app is connected and has a window for the Session, as before, so a person sees and shares the
 * tab; the Host's headless browser otherwise. Each call decides when it runs, so a Run keeps working
 * across an app that comes and goes, each browser keeping its own tabs. Only a definite answer that
 * the app has no window for the Session goes headless; a failed question leaves the call with the
 * app, whose own error then says what is wrong.
 */
export function makeRoutedBrowserPreviewAutomationService(
  input: RoutedBrowserPreviewAutomationInput,
) {
  const desktopServes = (scope: BrowserPreviewAutomationScope) =>
    input.desktopAttached()
      ? input.desktopHasSession(scope).pipe(Effect.orElseSucceed(() => true))
      : Effect.succeed(false)
  const onBrowser = <A>(
    scope: BrowserPreviewAutomationScope,
    run: (browser: BrowserPreviewAutomationServiceShape) => Effect.Effect<A, Error>,
  ) =>
    Effect.flatMap(
      Effect.suspend(() => desktopServes(scope)),
      (desktop) => (desktop ? run(input.desktop) : Effect.flatMap(input.headless, run)),
    )
  const shape: BrowserPreviewAutomationServiceShape = {
    status: (scope, target) => onBrowser(scope, (browser) => browser.status(scope, target)),
    open: (scope, open) => onBrowser(scope, (browser) => browser.open(scope, open)),
    navigate: (scope, navigate) => onBrowser(scope, (browser) => browser.navigate(scope, navigate)),
    resize: (scope, resize) => onBrowser(scope, (browser) => browser.resize(scope, resize)),
    setAppearance: (scope, appearance) =>
      onBrowser(scope, (browser) => browser.setAppearance(scope, appearance)),
    snapshot: (scope, target) => onBrowser(scope, (browser) => browser.snapshot(scope, target)),
    click: (scope, click) => onBrowser(scope, (browser) => browser.click(scope, click)),
    type: (scope, text) => onBrowser(scope, (browser) => browser.type(scope, text)),
    press: (scope, press) => onBrowser(scope, (browser) => browser.press(scope, press)),
    scroll: (scope, scroll) => onBrowser(scope, (browser) => browser.scroll(scope, scroll)),
    evaluate: (scope, evaluate) => onBrowser(scope, (browser) => browser.evaluate(scope, evaluate)),
    waitFor: (scope, wait) => onBrowser(scope, (browser) => browser.waitFor(scope, wait)),
    startRecording: (scope, target) =>
      onBrowser(scope, (browser) => browser.startRecording(scope, target)),
    stopRecording: (scope, target) =>
      onBrowser(scope, (browser) => browser.stopRecording(scope, target)),
  }
  return shape
}
