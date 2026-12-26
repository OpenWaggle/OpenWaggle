import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NOT_A_PROJECT_EXPLANATION,
  WATCH_CHECKS_FINISHED_EXPLANATION,
} from '../../model/detail-words'
import { answerPage, CROWDED, linkedSession, renderCrowded } from './action-row-fixtures'
import { CHECKS } from './detail-fixtures'

/*
 * The ⋯ menu's items for the row's buttons that moved into it on a narrow row: an item that is
 * off stays a stop for the keys and says why when pressed, as its button does.
 */

const MENU = 'More actions for this pull request'

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  readChangeRequestLinkedSessions: vi.fn(),
  startChangeRequestWatch: vi.fn(),
  workOnChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    startChangeRequestWatch: mocks.startChangeRequestWatch,
    workOnChangeRequest: mocks.workOnChangeRequest,
  }),
}))

function answerDetail(page: ChangeRequestPageDetail, checks?: ChangeRequestChecks) {
  mocks.readChangeRequest.mockImplementation(answerPage(page, checks))
}

/** Opens the menu from the keyboard and moves down to the named item, as a person would. */
async function reachItem(user: ReturnType<typeof userEvent.setup>, name: string) {
  screen.getByRole('button', { name: MENU }).focus()
  await user.keyboard('{Enter}')
  const menu = screen.getByRole('menu', { name: MENU })
  const items = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
  const index = items.findIndex((item) => item.textContent === name)
  await user.keyboard('{ArrowDown}'.repeat(index))
  return items[index]
}

/** The element the item's `aria-describedby` names, so the reason is more than a title. */
function reasonOf(item: HTMLElement | undefined) {
  return document.getElementById(item?.getAttribute('aria-describedby') ?? '')
}

beforeEach(() => {
  vi.clearAllMocks()
  answerDetail(CROWDED)
  mocks.readChangeRequestLinkedSessions.mockResolvedValue(linkedSession(false))
  mocks.startChangeRequestWatch.mockResolvedValue({ status: 'started' })
})

describe('ChangeRequestDetail ⋯ menu items', () => {
  // Checked against `aria-describedby={watch.off ? parts.reasonIds.watch …}` and `watch.toggle()`
  // in DetailFoldedItems.tsx: off, the item stays a stop for the keys and a press says why.
  it('keeps the menu’s Watch reachable when off, and says why on a press', async () => {
    // Every check of the head finished: the Host would end a watch at once.
    answerDetail({ ...CROWDED, detail: { ...CROWDED.detail, checksState: 'failing' } }, CHECKS)
    const user = userEvent.setup()
    await renderCrowded()
    // Off once the checks list answers: the failing rollup alone keeps Watch on.
    await waitFor(() =>
      expect(
        within(screen.getByRole('banner')).getByRole('button', { name: 'Watch' }),
      ).toHaveAttribute('aria-disabled', 'true'),
    )

    const item = await reachItem(user, 'Watch')
    expect(item).toHaveFocus()
    expect(item).toHaveAccessibleDescription(WATCH_CHECKS_FINISHED_EXPLANATION)
    expect(reasonOf(item)).toHaveTextContent(WATCH_CHECKS_FINISHED_EXPLANATION)
    await user.keyboard('{Enter}')

    expect(mocks.startChangeRequestWatch).not.toHaveBeenCalled()
    expect(within(screen.getByRole('banner')).getByRole('alert')).toHaveTextContent(
      WATCH_CHECKS_FINISHED_EXPLANATION,
    )
  })

  // Checked against `aria-disabled={work.pending}`, `aria-describedby={notProject ? …}` and
  // `OFF_ITEM_CLASS` in DetailFoldedItems.tsx: aria-disabled for not a project, `useMenuKeyboard`
  // skipped the item, so a keyboard never heard why, and it looked like any other.
  it('keeps the menu’s Work on this reachable outside every project, off, and says why', async () => {
    answerDetail({ ...CROWDED, projectPath: null })
    const user = userEvent.setup()
    await renderCrowded()

    const item = await reachItem(user, 'Work on this')
    expect(item).toHaveFocus()
    expect(item).toHaveClass('text-text-tertiary')
    expect(item).toHaveAccessibleDescription(NOT_A_PROJECT_EXPLANATION)
    expect(reasonOf(item)).toHaveTextContent(NOT_A_PROJECT_EXPLANATION)
    await user.keyboard('{Enter}')

    expect(mocks.workOnChangeRequest).not.toHaveBeenCalled()
    expect(within(screen.getByRole('banner')).getByRole('alert')).toHaveTextContent(
      NOT_A_PROJECT_EXPLANATION,
    )
  })

  // Checked against `watchPending` held in DetailActions.tsx and read by `useWatchToggle`: the
  // item's own state died with the menu, so reopened it showed nothing under way and a second
  // press sent a second start.
  it('keeps a start from the menu under way when the menu opens again, with no second start', async () => {
    let answer: (value: unknown) => void = () => undefined
    mocks.startChangeRequestWatch.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup()
    await renderCrowded()

    await reachItem(user, 'Watch')
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('menu')).toBeNull()
    const row = within(screen.getByRole('banner')).getByRole('button', { name: 'Watch' })
    expect(row).toHaveAttribute('aria-busy', 'true')
    await user.click(screen.getByRole('button', { name: MENU }))
    const item = screen.getByRole('menuitemcheckbox', { name: 'Watch' })
    expect(item).toHaveAttribute('aria-busy', 'true')
    expect(item).toHaveAttribute('aria-disabled', 'true')
    await user.click(item)

    expect(mocks.startChangeRequestWatch).toHaveBeenCalledTimes(1)
    answer({ status: 'started' })
    await waitFor(() => expect(row).not.toHaveAttribute('aria-busy'))
  })
})
