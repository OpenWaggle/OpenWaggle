import type { Locator, Page } from '@playwright/test'
import { regionOf, shootRegion, unionRegion } from './website-screenshot-capture-kit'
import { APPROVAL_TITLE, WORKING_TITLE } from './website-screenshot-essentials-scenarios'
import { ensureLiveSessions, sidebar } from './website-screenshot-essentials-setup'
import { HIVE_QUEEN_TITLE } from './website-screenshot-hive-fixture'
import { ensureMemoryChats } from './website-screenshot-memory-setup'
import {
  type CaptureContext,
  openSession,
  UI_TIMEOUT_MS,
  waitForUi,
  withWindowSize,
} from './website-screenshot-ui'

/**
 * The sidebar's own images (ADR 0093): the whole column, the search list and the Pages More
 * menu. They run after the Memory Chats are made, so Chats has rows, and before the Memory setup
 * dialog, which reloads the window.
 */

/**
 * Tall enough that Pages keeps its five rows: a shorter window folds them into More first.
 */
const SIDEBAR_WINDOW = { width: 1280, height: 1080 } as const
/** Two Sessions pinned for the whole-sidebar image, and unpinned after it. */
const PINNED_TITLES = [HIVE_QUEEN_TITLE, APPROVAL_TITLE] as const
/** A word in Chats' titles and in both projects' Sessions', so the list names each place. */
const SEARCH_QUERY = 'the'
/** Space above and below a part of the sidebar, inside its own edges. */
const SIDEBAR_PAD_PX = 8

async function togglePin(page: Page, title: string, pin: boolean) {
  const name = `${pin ? 'Pin' : 'Unpin'} session ${title}`
  await sidebar(page).getByRole('button', { name, exact: true }).first().click()
  await waitForUi(page)
}

/** Across the sidebar's full width, from the top of `top` to the bottom of `bottom`. */
async function sidebarSpan(page: Page, top: Locator, bottom: Locator) {
  const nav = await regionOf(sidebar(page))
  const first = await regionOf(top)
  const last = await regionOf(bottom)
  const y = first.y - SIDEBAR_PAD_PX
  return {
    x: nav.x,
    y,
    width: nav.width,
    height: last.y + last.height + SIDEBAR_PAD_PX - y,
  }
}

/** The whole sidebar, with two Sessions pinned, the Chats the Memory captures made and the chips. */
export async function captureSidebar(context: CaptureContext) {
  const { page } = context
  await ensureLiveSessions(context)
  await ensureMemoryChats(context)
  await openSession(page, WORKING_TITLE)
  for (const title of PINNED_TITLES) await togglePin(page, title, true)
  try {
    await withWindowSize(context, SIDEBAR_WINDOW, async () => {
      const nav = sidebar(page)
      await nav.locator('[data-qa="sidebar-section-pinned"]').waitFor({ timeout: UI_TIMEOUT_MS })
      await nav.locator('[data-qa="sidebar-state-strip"]').waitFor({ timeout: UI_TIMEOUT_MS })
      // Opening and pinning rows scrolled the lists under the pointer. Each section starts at its
      // first row, so Projects shows its first project's heading whatever ran before.
      await nav.locator('.sidebar-scroll').evaluateAll((lists) => {
        for (const list of lists) list.scrollTop = 0
      })
      await waitForUi(page)
      await shootRegion(context, 'sidebar.png', () => regionOf(nav), { hideScrollbars: true })
    })
  } finally {
    for (const title of PINNED_TITLES) await togglePin(page, title, false)
  }
}

/** Search with a word typed: the field in place of its row, and the ranked list below it. */
export async function captureSidebarSearch(context: CaptureContext) {
  const { page } = context
  const nav = sidebar(page)
  await nav.getByRole('button', { name: 'Search', exact: true }).click()
  const field = nav.getByRole('combobox', { name: 'Search sessions' })
  await field.waitFor({ timeout: UI_TIMEOUT_MS })
  await field.fill(SEARCH_QUERY)
  const list = nav.getByRole('listbox', { name: 'Sessions' })
  await list.getByRole('option').first().waitFor({ timeout: UI_TIMEOUT_MS })
  await waitForUi(page)
  try {
    await shootRegion(context, 'sidebar-search.png', () =>
      sidebarSpan(
        page,
        nav.getByRole('button', { name: 'New session', exact: true }),
        list.getByRole('option').last(),
      ),
    )
  } finally {
    await field.focus()
    await page.keyboard.press('Escape')
    await nav
      .getByRole('button', { name: 'Search', exact: true })
      .waitFor({ timeout: UI_TIMEOUT_MS })
  }
}

/** The Pages section with More open: the pages behind it and Arrange pages…. */
export async function captureSidebarPagesMore(context: CaptureContext) {
  const { page } = context
  const nav = sidebar(page)
  const pages = nav.locator('[data-qa="sidebar-pages"]')
  await nav.locator('[data-qa="sidebar-pages-more"]').click()
  const menu = page.getByRole('menu', { name: 'More pages' })
  await menu.waitFor({ timeout: UI_TIMEOUT_MS })
  await waitForUi(page)
  try {
    await shootRegion(
      context,
      'sidebar-pages-more.png',
      async () => {
        const span = await sidebarSpan(page, pages, pages)
        const open = await regionOf(menu)
        return unionRegion([span, { ...open, height: open.height + SIDEBAR_PAD_PX }])
      },
      { keepFocus: true },
    )
  } finally {
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden', timeout: UI_TIMEOUT_MS })
  }
}
