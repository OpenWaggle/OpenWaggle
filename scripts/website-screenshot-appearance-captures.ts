/**
 * Settings > Appearance in each Appearance (ADR 0105). Every other capture runs in Dark, which
 * `capture-website-screenshots.ts` sets at launch so the images never follow the capturing
 * computer; these two choose an Appearance in the setting itself and put Dark back.
 */
import type { Page } from '@playwright/test'
import { CROP_MARGIN_PX, regionOf, shootSettingsContent } from './website-screenshot-capture-kit'
import type { WebsiteScreenshot } from './website-screenshot-manifest'
import {
  type CaptureContext,
  openSettingsSection,
  UI_TIMEOUT_MS,
  withWindowSize,
} from './website-screenshot-ui'

const APPEARANCE_WINDOW = { width: 1100, height: 700 } as const

async function chooseAppearance(page: Page, choice: 'Light' | 'Dark') {
  const choices = page.getByRole('radiogroup', { name: 'Appearance' })
  await choices.getByRole('radio', { name: choice, exact: true }).click()
  await page
    .locator(`html[data-theme="${choice.toLowerCase()}"]`)
    .waitFor({ state: 'attached', timeout: UI_TIMEOUT_MS })
}

async function captureAppearance(
  context: CaptureContext,
  choice: 'Light' | 'Dark',
  file: WebsiteScreenshot,
) {
  const { page } = context
  await openSettingsSection(page, 'Appearance', 'Light and dark')
  await chooseAppearance(page, choice)
  try {
    await withWindowSize(context, APPEARANCE_WINDOW, async () => {
      // The choice and the syntax profiles that follow it, down to the end of their cards.
      const profiles = await regionOf(
        page
          .getByRole('region', { name: 'Color and syntax' })
          .getByRole('button', { name: 'Light', exact: true }),
      )
      await shootSettingsContent(context, file, profiles.y + profiles.height + CROP_MARGIN_PX)
    })
  } finally {
    await chooseAppearance(page, 'Dark')
  }
}

/** Settings > Appearance with Light chosen. */
export function captureSettingsAppearanceLight(context: CaptureContext) {
  return captureAppearance(context, 'Light', 'settings-appearance-light.png')
}

/** Settings > Appearance with Dark chosen. */
export function captureSettingsAppearanceDark(context: CaptureContext) {
  return captureAppearance(context, 'Dark', 'settings-appearance-dark.png')
}
