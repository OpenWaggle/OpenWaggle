import path from 'node:path'
import type { Page } from '@playwright/test'
import { shootRegion } from './website-screenshot-capture-kit'
import { HIVE_NESTED_WORKER_TITLE, HIVE_QUEEN_TITLE } from './website-screenshot-hive-fixture'
import type { ReadmeScreenshot } from './website-screenshot-manifest'
import {
  type CaptureContext,
  openSession,
  showRailSurface,
  UI_TIMEOUT_MS,
  waitForUi,
  withWindowSize,
} from './website-screenshot-ui'

/**
 * The README's hero: the Queen's conversation beside its Hive panel, in a run seeded with the
 * README variant of the Hive (no stuck Worker) and the Queen on Ask for Approval rather than the
 * default YOLO, so the first image a visitor sees shows neither.
 */

/** Where `--readme` publishes, relative to the repository root. */
export const README_SCREENSHOT_DIRECTORY = path.join('docs', 'media', 'readme')
/**
 * Chromium draws the window at twice its CSS size, so the README image is sharp on a
 * high-density display even when the capture runs on a standard one.
 */
export const README_DEVICE_SCALE_ARGUMENTS = ['--force-device-scale-factor=2'] as const
/**
 * The website's window size. A narrower one hides the composer's access mode label, which the
 * image is meant to show.
 */
const README_WINDOW = { width: 1600, height: 1000 } as const
/** The menu item's label. */
const ASK_FOR_APPROVAL = 'Ask for Approval'
/** The composer's button once the mode is set; its compact label is "Ask for approval". */
const ASKS_FOR_APPROVAL = /^Session access mode: Ask for approval$/iu

function hivePanel(page: Page) {
  return page.getByRole('region', { name: 'Hive' })
}

/** Sets the open Session's access mode from the composer, as a person would. */
async function askForApproval(page: Page) {
  const trigger = page.getByRole('button', { name: /^Session access mode:/u }).first()
  await trigger.waitFor({ timeout: UI_TIMEOUT_MS })
  if (ASKS_FOR_APPROVAL.test((await trigger.getAttribute('aria-label')) ?? '')) return
  await trigger.click()
  await page.getByRole('menuitemradio', { name: ASK_FOR_APPROVAL }).click()
  await page
    .getByRole('button', { name: ASKS_FOR_APPROVAL })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS })
  await waitForUi(page)
}

async function captureReadmeHive(context: CaptureContext) {
  const { page } = context
  await withWindowSize(context, README_WINDOW, async () => {
    await openSession(page, HIVE_QUEEN_TITLE)
    await askForApproval(page)
    await showRailSurface(page, 'Hive')
    const panel = hivePanel(page)
    await panel.getByText(HIVE_NESTED_WORKER_TITLE).first().waitFor({ timeout: UI_TIMEOUT_MS })
    // The tree, not the groups by next actor.
    const grouped = panel.getByRole('button', { name: 'By next actor' })
    if ((await grouped.getAttribute('aria-pressed')) === 'true') await grouped.click()
    await waitForUi(page)
    await shootRegion(
      context,
      'openwaggle-hive.png',
      { x: 0, y: 0, ...README_WINDOW },
      { lossless: true },
    )
  })
}

export const README_CAPTURES: Readonly<
  Record<ReadmeScreenshot, (context: CaptureContext) => Promise<void>>
> = {
  'openwaggle-hive.png': captureReadmeHive,
}
