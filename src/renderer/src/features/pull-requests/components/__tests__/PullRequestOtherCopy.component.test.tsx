import type { ChangeRequestPageRow } from '@shared/types/change-request-page'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import type { PullRequestRowData } from '../../lib/pull-request-synced-rows'
import { PullRequestRow } from '../PullRequestRow'
import { moveBetweenRows } from '../pull-request-rows-focus'

/* The control on a synced row that opens the request's other copy (ADR 0109). */

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))

const GITHUB = pageRow(7, {
  title: 'Trim parts when parsing',
  url: 'https://github.com/acme/widgets/pull/7',
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'widgets' },
})
const SOURCE: ChangeRequestPageRow = {
  ...GITHUB,
  url: 'https://source.tanstack.com/@acme/widgets/pull/7',
  repository: { ...GITHUB.repository, provider: 'tanstack-source', host: 'source.tanstack.com' },
}

function renderRows(rows: readonly PullRequestRowData[], tabbable = true, onOpen = vi.fn()) {
  render(
    <ul data-testid="list" onKeyDown={moveBetweenRows}>
      {rows.map((row, index) => (
        <li key={row.url}>
          <PullRequestRow
            row={row}
            selected={false}
            otherOpen={false}
            tabbable={tabbable && index === 0}
            linked={[]}
            onOpen={onOpen}
            onFocus={vi.fn()}
          />
        </li>
      ))}
    </ul>,
  )
  return onOpen
}

const sourceMark = () => screen.queryByTitle('TanStack Source, source.tanstack.com')

describe("a synced row's other copy", () => {
  // Failed against PullRequestRow.tsx with no OtherCopyControl: the Source copy had no way in.
  it('opens the TanStack Source copy from "+ SRC" on a row that opens GitHub', () => {
    const onOpen = renderRows([{ ...GITHUB, otherCopy: SOURCE }])
    const control = screen.getByRole('button', {
      name: 'Open the TanStack Source copy of acme/widgets #7',
    })

    expect(control).toHaveTextContent('+ SRC')
    expect(control).toHaveAttribute('title', 'Also on TanStack Source. Open that copy.')
    // No plain mark: the row opens the GitHub copy.
    expect(sourceMark()).toBeNull()
    fireEvent.click(control)
    expect(onOpen).toHaveBeenCalledWith(SOURCE.url)
  })

  it('names GitHub "+ GH" on a row that opens the TanStack Source copy, which keeps its mark', () => {
    renderRows([{ ...SOURCE, otherCopy: GITHUB }])

    expect(
      screen.getByRole('button', { name: 'Open the GitHub copy of acme/widgets #7' }),
    ).toHaveTextContent('+ GH')
    expect(sourceMark()).toHaveTextContent('SRC')
  })

  it('leaves a row on TanStack Source alone with its plain mark, which is no button', () => {
    renderRows([SOURCE])

    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(sourceMark()?.closest('button')).toHaveAttribute('data-pr-row')
  })

  it("keeps the control out of the row's accessible name and after the row in Tab order", () => {
    renderRows([{ ...GITHUB, otherCopy: SOURCE }], false)
    const [row, control] = screen.getAllByRole('button')

    expect(row).toHaveAccessibleName(/Trim parts when parsingGitHubacme\/widgets #7.*updated/)
    expect(row).not.toHaveAccessibleName(/SRC/)
    expect(row?.nextElementSibling).toBe(control)
    // Reached by Tab only from the row Tab reaches, so the list stays one stop.
    expect(control).toHaveAttribute('tabindex', '-1')
  })

  // Failed against pull-request-rows-focus.ts `moveBetweenRows`, which found no row for the
  // focused control and left the arrow keys dead there.
  it('moves to the next row on ArrowDown from the control', () => {
    renderRows([
      { ...GITHUB, otherCopy: SOURCE },
      { ...GITHUB, url: `${GITHUB.url}0`, number: 70 },
    ])
    const list = screen.getByTestId('list')
    const control = within(list).getByRole('button', { name: /Open the TanStack Source copy/ })
    control.focus()

    fireEvent.keyDown(control, { key: 'ArrowDown' })

    expect(document.activeElement).toHaveAttribute('data-url', `${GITHUB.url}0`)
  })

  // Failed against PullRequestRow.tsx marking the row's button current for either copy: with the
  // other copy open, the row and its control were both "current".
  it('marks only the control current while the other copy is open', () => {
    render(
      <PullRequestRow
        row={{ ...GITHUB, otherCopy: SOURCE }}
        selected
        otherOpen
        tabbable
        linked={[]}
        onOpen={vi.fn()}
        onFocus={vi.fn()}
      />,
    )

    const current = document.querySelectorAll('[aria-current="true"]')
    expect([...current]).toEqual([
      screen.getByRole('button', { name: 'Open the TanStack Source copy of acme/widgets #7' }),
    ])
  })
})
