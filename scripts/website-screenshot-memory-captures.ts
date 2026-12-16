import type { Page } from '@playwright/test'
import {
  CROP_MARGIN_PX,
  regionOf,
  shootRegion,
  shootSettingsContent,
  spanRegion,
  unionRegion,
} from './website-screenshot-capture-kit'
import { chatRow, ensureMemoryChats, noteApprovalCard } from './website-screenshot-memory-setup'
import {
  BOOKING_TITLE,
  DINNER_TITLE,
  DINNER_TUESDAY_REPLY_START,
  FIRST_SAVE_PROMPT,
  FIRST_SAVE_TITLE,
  TRIP_TITLE,
} from './website-screenshot-memory-scenarios'
import {
  type CaptureContext,
  leaveSettings,
  openSession,
  openSettingsSection,
  UI_TIMEOUT_MS,
  waitForUi,
  withWindowSize,
} from './website-screenshot-ui'

/** Below the last reply: its timestamp row starts a few pixels lower. */
const REPLY_BOTTOM_PAD_PX = 6

/** Settings > Memory reads at the size of the other Settings images. */
const SETTINGS_WINDOW = { width: 1280, height: 1100 } as const

function transcriptText(page: Page, text: string) {
  return page.getByRole('log').getByText(text, { exact: true }).first()
}

/** The first save in a Chat: its row with Undo, and the explanation of Memory under it. */
export async function captureMemorySavedRow(context: CaptureContext) {
  const { page } = context
  await ensureMemoryChats(context)
  await openSession(page, FIRST_SAVE_TITLE)
  const saved = page.locator('[data-note-change="saved"]').first()
  const explanation = page.locator('[data-qa="memory-first-save-explanation"]')
  await explanation.waitFor({ timeout: UI_TIMEOUT_MS })
  await shootRegion(context, 'memory-saved-row.png', async () => {
    const top = await regionOf(transcriptText(page, FIRST_SAVE_PROMPT))
    const row = await regionOf(saved)
    return spanRegion({
      top,
      bottom: await regionOf(explanation),
      across: unionRegion([row, top]),
      pad: CROP_MARGIN_PX,
    })
  })
}

/** A save after reading a web page, waiting on its card above the composer. */
export async function captureMemoryApprovalCard(context: CaptureContext) {
  const { page } = context
  await ensureMemoryChats(context)
  await openSession(page, BOOKING_TITLE)
  const card = noteApprovalCard(page)
  await card.getByRole('button', { name: 'Save note', exact: true }).waitFor({
    timeout: UI_TIMEOUT_MS,
  })
  // The card and the message box under it; the conversation above shows the same request.
  await shootRegion(context, 'memory-approval-card.png', async () =>
    unionRegion(
      [
        await regionOf(card),
        await regionOf(page.getByRole('region', { name: 'Composer file drop zone' })),
      ],
      CROP_MARGIN_PX,
    ),
  )
}

/** A Chat's loaded-notes line, and the divider where a note saved elsewhere arrived, open. */
export async function captureMemoryChatMarkers(context: CaptureContext) {
  const { page } = context
  await ensureMemoryChats(context)
  await openSession(page, DINNER_TITLE)
  const loaded = page.locator('[data-memory-marker="loaded"]').first()
  const changed = page.locator('[data-memory-marker="changed"]').first()
  await changed.getByRole('button').first().click()
  await changed.locator('ul').waitFor({ timeout: UI_TIMEOUT_MS })
  await loaded.getByRole('button').first().click()
  await loaded.locator('ul').waitFor({ timeout: UI_TIMEOUT_MS })
  await waitForUi(page)
  await shootRegion(
    context,
    'memory-chat-markers.png',
    async () =>
      spanRegion({
        top: await regionOf(loaded),
        bottom: await regionOf(page.getByRole('log').getByText(DINNER_TUESDAY_REPLY_START).first()),
        across: await regionOf(changed),
        pad: CROP_MARGIN_PX,
        // Keeps the reply's timestamp row out.
        bottomPad: REPLY_BOTTOM_PAD_PX,
      }),
    { hideScrollbars: true },
  )
}

/** Settings > Memory with the Personal notes the Chats saved. */
export async function captureMemorySettings(context: CaptureContext) {
  const { page } = context
  await ensureMemoryChats(context)
  await withWindowSize(context, SETTINGS_WINDOW, async () => {
    await openSettingsSection(page, 'Memory', 'Memory')
    const onDemand = page.getByRole('region', { name: 'On demand' })
    await onDemand.getByRole('listitem').first().waitFor({ timeout: UI_TIMEOUT_MS })
    const box = await regionOf(onDemand)
    await shootSettingsContent(context, 'memory-settings.png', box.y + box.height + CROP_MARGIN_PX)
    await leaveSettings(page)
  })
}

/** The delete dialog of a Chat that saved two notes, with its notes listed. */
export async function captureMemoryDeleteChat(context: CaptureContext) {
  const { page } = context
  await ensureMemoryChats(context)
  await openSession(page, TRIP_TITLE)
  await chatRow(page, TRIP_TITLE).click({ button: 'right' })
  await page.getByRole('button', { name: 'Delete session', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Show notes', exact: true }).click()
  await dialog.getByRole('listitem').first().waitFor({ timeout: UI_TIMEOUT_MS })
  await shootRegion(context, 'memory-delete-chat.png', async () =>
    unionRegion([await regionOf(dialog)], CROP_MARGIN_PX),
  )
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'hidden', timeout: UI_TIMEOUT_MS })
}

/** The one-time dialog an existing user sees after the update, as a restart brings it up. */
export async function captureMemorySetupDialog(context: CaptureContext) {
  const { page } = context
  await ensureMemoryChats(context)
  await page.evaluate(async () => {
    await window.api.updateSettings({ memoryExistingUserSetup: 'pending' })
  })
  await page.reload()
  const dialog = page.getByRole('dialog').filter({ hasText: 'The agent can now keep notes' })
  await dialog.getByRole('button', { name: 'Turn on', exact: true }).waitFor({
    timeout: UI_TIMEOUT_MS,
  })
  await waitForUi(page)
  await shootRegion(context, 'memory-setup-dialog.png', async () =>
    unionRegion([await regionOf(dialog)], CROP_MARGIN_PX),
  )
  // Not now keeps the switches as they are and never asks again.
  await dialog.getByRole('button', { name: 'Not now', exact: true }).click()
  await dialog.waitFor({ state: 'hidden', timeout: UI_TIMEOUT_MS })
}
