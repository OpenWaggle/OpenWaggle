import type {
  BrowserPreviewAutomationClickInput,
  BrowserPreviewAutomationScrollInput,
  BrowserPreviewAutomationTypeInput,
  BrowserPreviewAutomationWaitInput,
} from '@shared/types/browser-preview-automation'
import type { BrowserPreviewAutomationActionContext } from '../electron/browser-preview/browser-preview-automation-control'
import type {
  BrowserPreviewScrollPageInput,
  BrowserPreviewTypePageInput,
  BrowserPreviewWaitPageInput,
} from './browser-preview-automation-page-functions'

/** The selector fields every targeted automation input shares. */
export type BrowserPreviewAutomationLocatorInput = Pick<
  BrowserPreviewAutomationClickInput,
  'selector' | 'locator'
>

/** The Playwright selector an input targets: its locator, or its CSS selector as `css=`. */
export function browserPreviewAutomationLocator(input: BrowserPreviewAutomationLocatorInput) {
  return input.locator ?? (input.selector ? `css=${input.selector}` : null)
}

/** Installs Playwright's InjectedScript when the input targets an element by locator. */
export async function ensureLocatorRuntime(
  context: Pick<BrowserPreviewAutomationActionContext, 'ensurePlaywright'>,
  input: BrowserPreviewAutomationLocatorInput,
) {
  if (browserPreviewAutomationLocator(input) !== null) await context.ensurePlaywright()
}

/** The data each page function receives for an automation input (`...-page-functions.ts`). */
export function browserPreviewTypePageInput(input: BrowserPreviewAutomationTypeInput) {
  return {
    locator: browserPreviewAutomationLocator(input),
    text: input.text,
    clear: input.clear ?? false,
  } satisfies BrowserPreviewTypePageInput
}

export function browserPreviewScrollPageInput(input: BrowserPreviewAutomationScrollInput) {
  return {
    locator: browserPreviewAutomationLocator(input),
    deltaX: input.deltaX ?? 0,
    deltaY: input.deltaY ?? 0,
  } satisfies BrowserPreviewScrollPageInput
}

export function browserPreviewWaitPageInput(input: BrowserPreviewAutomationWaitInput) {
  return {
    locator: browserPreviewAutomationLocator(input),
    text: input.text ?? null,
    urlIncludes: input.urlIncludes ?? null,
  } satisfies BrowserPreviewWaitPageInput
}
