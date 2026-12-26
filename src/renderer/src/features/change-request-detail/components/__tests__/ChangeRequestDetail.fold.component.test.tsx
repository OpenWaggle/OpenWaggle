import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NARROWEST_ROW_PX } from '../../model/action-fold'
import { CROWDED, linkedSession, renderCrowded } from './action-row-fixtures'
import { answerSection, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/*
 * The header's action row keeps to one line (issue #702, QA round 2). jsdom draws no container
 * query, so these tests read the classes: a button that leaves the row hides below the same width
 * its ⋯ menu item shows below, so exactly one of the two is there at any width.
 */

const HOST_LABEL = `Open pull request #${String(PAGE_DETAIL.detail.number)} on GitHub`
const REM_PX = 16

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  readChangeRequestLinkedSessions: vi.fn(),
  startChangeRequestWatch: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    startChangeRequestWatch: mocks.startChangeRequestWatch,
  }),
}))

type SectionRequest = Parameters<typeof answerSection>[1]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.readChangeRequest.mockImplementation((target: unknown, request: SectionRequest) =>
    request === 'detail'
      ? Promise.resolve({ section: 'detail', outcome: { ok: true, value: CROWDED } })
      : answerSection(target, request),
  )
  mocks.readChangeRequestLinkedSessions.mockResolvedValue(linkedSession(false))
  mocks.startChangeRequestWatch.mockResolvedValue({ status: 'started' })
})

/** The width in rem below which the row hides a part, or null where it never does. */
function hidesBelow(element: Element) {
  const found = /@max-\[(\d+)rem\]\/actions:hidden/u.exec(element.getAttribute('class') ?? '')
  return found === null ? null : Number(found[1])
}

/** The width in rem below which a part shows, or null where it shows at every width or none. */
function showsBelow(element: Element) {
  const found = /\bhidden @max-\[(\d+)rem\]\/actions:flex/u.exec(
    element.getAttribute('class') ?? '',
  )
  return found === null ? null : Number(found[1])
}

describe('ChangeRequestDetail action row', () => {
  // Checked against `inMenu: showBelow(menuFrom)` and `linkedInMenu` in action-fold.ts.
  it('moves each button that leaves the narrowest row into the ⋯ menu, by the same name', async () => {
    const user = userEvent.setup()
    await renderCrowded()
    const header = screen.getByRole('banner')
    const row = within(header).getByRole('button', { name: 'Open Session' }).parentElement
    const moved = ['Open in Changes', 'Work on this', 'Watch', HOST_LABEL]
    const rowButtons = moved.map((name) => within(header).getByRole('button', { name }))

    expect(row).not.toHaveClass('flex-wrap')
    expect(hidesBelow(within(header).getByRole('button', { name: 'Open Session' }))).toBeNull()
    await user.click(screen.getByRole('button', { name: 'More actions for this pull request' }))
    const menu = screen.getByRole('menu', { name: 'More actions for this pull request' })
    for (const [index, name] of moved.entries()) {
      const item = within(menu).getByRole(name === 'Watch' ? 'menuitemcheckbox' : 'menuitem', {
        name,
      })
      const below = hidesBelow(rowButtons[index] ?? item)
      expect(below, name).not.toBeNull()
      expect(showsBelow(item), name).toBe(below)
      expect((below ?? 0) * REM_PX, name).toBeGreaterThan(NARROWEST_ROW_PX)
    }
  })

  // Checked against `mergeShort: showBelow(at('short-merge'))` in action-fold.ts.
  it('says the merge method short on the narrowest row, its full name kept', async () => {
    await renderCrowded()
    const merge = screen.getByRole('button', { name: 'Create a merge commit' })
    const long = within(merge).getByText('Create a merge commit')
    const short = within(merge).getByText('Merge')

    expect(hidesBelow(long)).not.toBeNull()
    expect(showsBelow(short)).toBe(hidesBelow(long))
    expect((hidesBelow(long) ?? 0) * REM_PX).toBeGreaterThan(NARROWEST_ROW_PX)
  })

  // Checked against `void watch.toggle()` in DetailFoldedItems.tsx.
  it('reaches a moved action by keyboard and runs it', async () => {
    const user = userEvent.setup()
    await renderCrowded()

    screen.getByRole('button', { name: 'More actions for this pull request' }).focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('menuitem', { name: 'Open in Changes' })).toHaveFocus()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getByRole('menuitemcheckbox', { name: 'Watch' })).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(mocks.startChangeRequestWatch).toHaveBeenCalledWith(
      'session-3',
      { url: REQUEST_URL },
      'checks',
    )
    expect(screen.queryByRole('menu')).toBeNull()
  })

  // Checked against `focusChecked={false}` in DetailLifecycleMenu.tsx.
  it('opens the menu on its first item while Watch is on', async () => {
    const user = userEvent.setup()
    mocks.readChangeRequestLinkedSessions.mockResolvedValue(linkedSession(true))
    await renderCrowded()

    await user.click(screen.getByRole('button', { name: 'More actions for this pull request' }))

    // Named as the row's button is: Watching while it is on (`watch.label` in DetailFoldedItems.tsx).
    expect(screen.getByRole('menuitemcheckbox', { name: 'Watching' })).toBeChecked()
    expect(screen.getByRole('menuitem', { name: 'Open in Changes' })).toHaveFocus()
  })
})
