import type { Page } from '@playwright/test'
import { CROP_MARGIN_PX, regionOf, shootRegion } from './website-screenshot-capture-kit'
import {
  backToApp,
  type CaptureContext,
  openSidebarPage,
  sidebarPageBody,
  UI_TIMEOUT_MS,
  waitForUi,
  withWindowSize,
} from './website-screenshot-ui'
import { writeUsageCostSessions } from './website-screenshot-usage-cost-fixture'

/**
 * The Usage & Cost page over the made-up Pi sessions (`website-screenshot-usage-cost-fixture.ts`).
 * The page reads every Pi session file in the scratch agent directory, so these captures run
 * before any capture starts a real Run, whose session file would add a Temporary directory row.
 */

/** Tall enough for the header, totals, daily chart and the fixture's project list. */
const USAGE_WINDOW = { width: 1360, height: 1200 } as const
/** Above the Pages section. */
const SECTION_PAD_PX = 8

const written = new WeakMap<Page, Promise<void>>()

function writeSessionsOnce(context: CaptureContext) {
  const existing = written.get(context.page)
  if (existing) return existing
  const next = writeUsageCostSessions({ ...context, now: new Date() })
  written.set(context.page, next)
  return next
}

function usageHeading(page: Page) {
  return sidebarPageBody(page).getByRole('heading', { name: 'Usage & Cost', exact: true })
}

function projectsSection(page: Page) {
  return sidebarPageBody(page).getByRole('region', { name: 'Projects', exact: true })
}

async function openUsagePage(context: CaptureContext) {
  const { page } = context
  await writeSessionsOnce(context)
  await openSidebarPage(page, 'usage')
  await usageHeading(page).waitFor({ timeout: UI_TIMEOUT_MS })
  await projectsSection(page).getByRole('checkbox').first().waitFor({ timeout: UI_TIMEOUT_MS })
  await waitForUi(page)
}

/** The page from its title down on the Projects tab: totals, the daily chart and the project list. */
export async function captureUsageCostPage(context: CaptureContext) {
  const { page } = context
  await withWindowSize(context, USAGE_WINDOW, async () => {
    await openUsagePage(context)
    await shootRegion(
      context,
      'usage-cost-page.png',
      async () => {
        const heading = await regionOf(usageHeading(page))
        const projects = await regionOf(projectsSection(page))
        const left = heading.x - CROP_MARGIN_PX
        const top = heading.y - CROP_MARGIN_PX
        return {
          x: left,
          y: top,
          width: projects.x + projects.width + CROP_MARGIN_PX - left,
          height: projects.y + projects.height + CROP_MARGIN_PX - top,
        }
      },
      { hideScrollbars: true },
    )
    await backToApp(page)
  })
}

/**
 * The Pages section with the Usage & Cost row outlined, showing today's spend. The row reads the
 * spend every 5 minutes, so the window reloads to read the fixture sessions written just before.
 */
export async function captureUsageCostSidebarRow(context: CaptureContext) {
  const { page } = context
  await writeSessionsOnce(context)
  await backToApp(page)
  await page.reload()
  await page
    .getByRole('button', { name: 'New session' })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS })
  const pages = page
    .getByRole('navigation', { name: 'Sidebar' })
    .locator('[data-qa="sidebar-pages"]')
  const row = pages.locator('[data-qa="sidebar-page-row"][data-page="usage"]')
  await row.locator('[data-qa="sidebar-page-spend"]').waitFor({ timeout: UI_TIMEOUT_MS })
  await waitForUi(page)
  const section = await regionOf(pages)
  await shootRegion(
    context,
    'usage-cost-sidebar-row.png',
    // Padded above only: the next section's heading starts right below Pages.
    { ...section, y: section.y - SECTION_PAD_PX, height: section.height + SECTION_PAD_PX },
    { outline: await regionOf(row) },
  )
}
