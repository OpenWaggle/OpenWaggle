import { expect, type Page } from '@playwright/test'
import { prepareEssentials, sendMessage, sidebar } from './website-screenshot-essentials-setup'
import {
  BOOKING_PROMPT,
  BOOKING_TITLE,
  type BookingSite,
  DINNER_FOLLOW_UP,
  DINNER_PROMPT,
  DINNER_TITLE,
  FIRST_SAVE_PROMPT,
  FIRST_SAVE_TITLE,
  GYM_PROMPT,
  GYM_TITLE,
  startBookingSite,
  TAX_PROMPT,
  TAX_TITLE,
  TRIP_PROMPT,
  TRIP_TITLE,
} from './website-screenshot-memory-scenarios'
import { type CaptureContext, openSession, UI_TIMEOUT_MS, waitForUi } from './website-screenshot-ui'

/** A Run against the scripted model, from the prompt to its last reply. */
const RUN_TIMEOUT_MS = 60_000
/** How often the capture looks for the card or a tool approval. */
const POLL_MS = 500

/** The note approval card docked above the composer. */
export function noteApprovalCard(page: Page) {
  return page.locator('[data-note-approval-ribbon="true"]')
}

/** A new Chat with its first message, once the Title model named it. */
async function startChat(page: Page, prompt: string, title: string) {
  await sidebar(page).getByRole('button', { name: 'New chat', exact: true }).first().click()
  await page
    .getByTestId('composer-toolbar')
    .getByRole('button', { name: /GPT-5\.4/ })
    .waitFor({ timeout: UI_TIMEOUT_MS })
  await waitForUi(page)
  await sendMessage(page, prompt)
  await page
    .locator('header')
    .getByText(title, { exact: true })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS })
}

/** Waits until the open Session's Run ended: the composer offers no Cancel. */
async function waitForIdle(page: Page) {
  const cancel = page.getByTestId('composer-toolbar').getByTitle('Cancel', { exact: true })
  await expect(cancel).toHaveCount(0, { timeout: RUN_TIMEOUT_MS })
  await waitForUi(page)
}

/**
 * Ask for approval asks before some tools; the page reader is one in some builds. Allows each
 * tool request once until the note approval card shows, which is the state the capture wants.
 */
async function waitForNoteApproval(page: Page) {
  const allow = page.getByRole('button', { name: 'Allow once', exact: true })
  const card = noteApprovalCard(page)
  const deadline = Date.now() + RUN_TIMEOUT_MS
  while (Date.now() < deadline) {
    if ((await card.count()) > 0) return
    if ((await allow.count()) > 0) await allow.first().click()
    await page.waitForTimeout(POLL_MS)
  }
  throw new Error('The note approval card never showed.')
}

interface MemoryState {
  readonly booking: BookingSite
}

const prepared = new WeakMap<Page, Promise<MemoryState>>()

/**
 * The Chats behind every Memory image, played once per run by the first Memory capture: a first
 * save, a Chat that saved two notes, a third save, a Chat that saw a note arrive from another
 * Chat between its messages, and a save after reading a web page, left waiting on its card.
 */
async function playMemoryChats(context: CaptureContext) {
  await prepareEssentials(context)
  const { page } = context
  await startChat(page, FIRST_SAVE_PROMPT, FIRST_SAVE_TITLE)
  await waitForIdle(page)
  await startChat(page, TRIP_PROMPT, TRIP_TITLE)
  await waitForIdle(page)
  await startChat(page, TAX_PROMPT, TAX_TITLE)
  await waitForIdle(page)
  await startChat(page, DINNER_PROMPT, DINNER_TITLE)
  await waitForIdle(page)
  // Saved in another Chat while the dinner Chat is idle: it arrives with the next message there.
  await startChat(page, GYM_PROMPT, GYM_TITLE)
  await waitForIdle(page)
  await openSession(page, DINNER_TITLE)
  await sendMessage(page, DINNER_FOLLOW_UP)
  await page.locator('[data-memory-marker="changed"]').first().waitFor({ timeout: RUN_TIMEOUT_MS })
  await waitForIdle(page)
  const booking = await startBookingSite()
  await startChat(page, `${BOOKING_PROMPT} ${booking.url}`, BOOKING_TITLE)
  await waitForNoteApproval(page)
  return { booking } satisfies MemoryState
}

export function ensureMemoryChats(context: CaptureContext) {
  const existing = prepared.get(context.page)
  if (existing) return existing
  const next = playMemoryChats(context)
  prepared.set(context.page, next)
  return next
}

/**
 * Ends what the Memory captures left waiting, so the Session Host can drain: the booking Chat's
 * note approval, declined, and its page server. Does nothing when no Memory capture ran.
 */
export async function settleMemory(page: Page) {
  const state = await prepared.get(page)?.catch(() => null)
  if (!state) return
  await openSession(page, BOOKING_TITLE)
  const decline = noteApprovalCard(page).getByRole('button', { name: 'Don’t save', exact: true })
  if ((await decline.count()) > 0) {
    await decline.click()
    await waitForIdle(page)
  }
  await state.booking.close()
}

/** The open Chat's sidebar row, for its menu. */
export function chatRow(page: Page, title: string) {
  return sidebar(page).getByRole('button', { name: title, exact: true }).first()
}
