import { expect } from '@playwright/test'
import { seedSingleSession } from './support/session-fixtures'
import { centerOf, CROP_MARGIN_PX, regionOf, shootRegion } from './website-screenshot-capture-kit'
import { prepareEssentials, sidebar } from './website-screenshot-essentials-setup'
import { MINUTE_MS } from './website-screenshot-essentials-tool-rows'
import { type CaptureContext, openSession, UI_TIMEOUT_MS, waitForUi } from './website-screenshot-ui'

/**
 * The prompt rail (ADR 0075) beside a jotter session long enough to show it: one line per message
 * the user sent, the turns on screen brighter, and the preview of an earlier message. Seeded
 * after the other jotter captures, and cropped to the conversation, so its sidebar row changes
 * no earlier image and later rows do not change this one.
 */

const SESSION_TITLE = 'Fix the offline sync queue'
const MODEL_ID = 'gpt-5.4'
/** The message whose preview the image shows: early in the session, above what is on screen. */
const PREVIEWED_MESSAGE = 3
/**
 * The preview lies over the conversation. The capture scrolls this message level with it, so the
 * preview covers the empty space left of a short bubble and none of an answer.
 */
const MESSAGE_BESIDE_PREVIEW = 'Does the conflict resolver still see edits in order?'
/** Conversation shown above and below the rail, which is short and centred in the transcript. */
const CONTEXT_ABOVE_AND_BELOW_PX = 150
/** Left of the rail, which sits 12px from the sidebar's edge: less than that keeps the edge out. */
const RAIL_LEFT_PAD_PX = 8

const TURNS = [
  [
    'Notes I edit offline sometimes come back with the old text after a sync. Where would that happen?',
    'In `src/sync/queue.ts`. `flush()` sends edits in the order they were queued, but a retry puts the failed edit at the back, so an older edit can land after a newer one.',
  ],
  [
    'Show me the retry path.',
    '`retryLater(job)` in `src/sync/queue.ts` calls `this.jobs.push(job)`. The queue has no per-note ordering, so the retried job waits behind every edit made since.',
  ],
  [
    'Keep the order per note: a retried edit must go before newer edits to the same note.',
    'Done. The queue now keeps one list per note id, and a retry goes back to the front of its note’s list. Edits to other notes are not held up.',
  ],
  [
    'Add a test for two edits to one note where the first one fails once.',
    'Added `keeps a retried edit ahead of a newer one` to `src/sync/__tests__/queue.test.ts`. It fails on `main` and passes with the change.',
  ],
  [
    'What happens to the queue if the app quits mid-flush?',
    'The queue is saved after every change, so it is read back on the next launch. The edit that was being sent has no acknowledgement and is sent again, and the server ignores a repeated edit id.',
  ],
  [
    MESSAGE_BESIDE_PREVIEW,
    'Yes. `conflict-resolver.ts` compares each edit’s base revision, not its arrival time, and its 9 tests pass unchanged.',
  ],
  [
    'Run the whole suite.',
    'All 30 tests pass: 15 in `notes-store`, 9 in `conflict-resolver` and 6 in `retry`.',
  ],
  [
    'Write the changelog line.',
    '`fix(sync): keep a note’s offline edits in order when one has to be retried`',
  ],
] as const

function messages(now: number) {
  return TURNS.flatMap(([prompt, answer], turn) => {
    const askedAt = now - (TURNS.length - turn) * MINUTE_MS
    return [
      {
        id: `website-prompt-rail-${String(turn)}-prompt`,
        role: 'user',
        createdAt: askedAt,
        parts: [{ type: 'text', text: prompt }],
      },
      {
        id: `website-prompt-rail-${String(turn)}-answer`,
        role: 'assistant',
        createdAt: askedAt + 1,
        model: MODEL_ID,
        parts: [{ type: 'text', text: answer }],
      },
    ]
  })
}

async function seedPromptRailSession(context: CaptureContext) {
  const { project } = await prepareEssentials(context)
  const now = Date.now()
  await seedSingleSession(context.userDataDir, {
    title: SESSION_TITLE,
    projectPath: project.projectPath,
    updatedAt: now,
    messages: messages(now),
  })
  await context.page.reload()
  await expect(
    sidebar(context.page).getByRole('button', { name: SESSION_TITLE, exact: true }),
  ).toBeVisible({ timeout: UI_TIMEOUT_MS })
}

/**
 * The rail with the preview of the third message open. The preview is opened from the keyboard:
 * a shot parks the pointer, which would close one opened by pointing.
 */
export async function capturePromptRail(context: CaptureContext) {
  const { page } = context
  await seedPromptRailSession(context)
  await openSession(page, SESSION_TITLE)
  const rail = page.getByRole('navigation', { name: 'User messages' })
  await rail.waitFor({ timeout: UI_TIMEOUT_MS })
  await rail
    .getByRole('button', { name: `Jump to user message ${String(PREVIEWED_MESSAGE)}`, exact: true })
    .focus()
  const preview = page.getByRole('tooltip')
  const log = page.getByRole('log', { name: 'Chat messages' })
  const beside = log.getByText(MESSAGE_BESIDE_PREVIEW, { exact: true })
  const apart = centerOf(await regionOf(beside)).y - centerOf(await regionOf(preview)).y
  await page.mouse.move(centerOf(await regionOf(beside)).x, centerOf(await regionOf(beside)).y)
  await page.mouse.wheel(0, apart)
  await waitForUi(page)
  const conversation = log.locator('[data-chat-content-frame]').first()
  await shootRegion(
    context,
    'prompt-rail.png',
    async () => {
      const markers = await regionOf(rail)
      const frame = await regionOf(conversation)
      const left = markers.x - RAIL_LEFT_PAD_PX
      const top = markers.y - CONTEXT_ABOVE_AND_BELOW_PX
      return {
        x: left,
        y: top,
        width: frame.x + frame.width + CROP_MARGIN_PX - left,
        height: markers.height + CONTEXT_ABOVE_AND_BELOW_PX + CONTEXT_ABOVE_AND_BELOW_PX,
      }
    },
    { outline: await regionOf(rail), keepFocus: true, hideScrollbars: true },
  )
}
