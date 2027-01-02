import { SessionId } from '@shared/types/brand'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { NOT_A_PROJECT_HINT, PullRequestRow } from '../PullRequestRow'

const NOT_A_PROJECT_WORDS =
  'This repository is not one of your projects yet. You can read and review the request, or choose Work on this to clone it and start a Session.'
import { linkedSessionsLabel } from '../PullRequestRowSessions'

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigateMock }))

function session(id: string, overrides: Partial<ChangeRequestLinkedSession> = {}) {
  const linked: ChangeRequestLinkedSession = {
    sessionId: SessionId(id),
    title: `Session ${id}`,
    projectPath: '/work/jotter',
    watching: false,
    archived: false,
    onRequestBranch: false,
    ...overrides,
  }
  return linked
}

function renderRow(
  row = pageRow(7),
  linked: readonly ChangeRequestLinkedSession[] = [],
  onOpen = vi.fn(),
) {
  render(
    <PullRequestRow
      row={row}
      selected={false}
      otherOpen={false}
      tabbable
      linked={linked}
      onOpen={onOpen}
      onFocus={vi.fn()}
    />,
  )
  return { onOpen, button: screen.getByRole('button', { name: /Request 7/ }) }
}

beforeEach(() => navigateMock.mockReset())

describe('a request row (story 37)', () => {
  it('names the state, title, repository, author, checks and age, and opens on click', () => {
    const { button, onOpen } = renderRow(pageRow(7, { reviewDecision: 'approved' }))

    expect(button).toHaveTextContent('Open pull request: Request 7')
    expect(button).toHaveTextContent('acme/jotter #7')
    expect(button).toHaveTextContent('octo')
    expect(within(button).getByTitle('Checks pass')).toHaveClass('text-success')
    expect(button).toHaveTextContent('Approved')
    expect(button.querySelector('time')).toHaveAttribute('dateTime', '2026-12-17T10:00:00.000Z')

    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledWith(pageRow(7).url)
  })

  it('says a request whose checks have not finished has them running, as the sidebar does', () => {
    const { button } = renderRow(pageRow(7, { checksState: 'pending' }))
    expect(within(button).getByTitle('Checks running')).toHaveClass('text-warning')
    expect(button).toHaveTextContent('Checks running')
  })

  it('gives the title two lines, with the whole title in its tooltip', () => {
    const title = 'chore(appearance): make every screen read correctly in the light theme'
    const { button } = renderRow(pageRow(7, { title: `Request 7 ${title}` }))
    const line = within(button).getByTitle(`Request 7 ${title}`)
    expect(line).toHaveClass('line-clamp-2')
  })

  it('marks a repository that is no project here with a quiet glyph and its reason (story 45)', () => {
    const { button } = renderRow(pageRow(7, { projectPath: null }))
    // The page, the detail and the Host say "not a project" in these words (the user guide's).
    const mark = within(button).getByTitle(NOT_A_PROJECT_WORDS)
    expect(mark).toHaveClass('text-text-muted')
    expect(mark).toHaveTextContent(/^, not a project$/)
    expect(mark.querySelector('svg')).toBeTruthy()
  })

  it('adds nothing for a repository that is a project here', () => {
    const { button } = renderRow()
    expect(within(button).queryByTitle(NOT_A_PROJECT_HINT)).toBeNull()
    expect(button).not.toHaveTextContent('project')
  })

  it('marks a GitLab merge request', () => {
    const gitlab = pageRow(7, {
      repository: { provider: 'gitlab', host: 'gitlab.com', owner: 'acme', repository: 'jotter' },
    })
    const { button } = renderRow(gitlab)
    expect(button).toHaveTextContent('Open merge request: Request 7')
    expect(button).toHaveTextContent('acme/jotter !7')
    expect(within(button).getByTitle('GitLab, gitlab.com')).toHaveTextContent('GL')
  })

  // Fails against `provider === 'gitlab' ? { mark: 'GL', name: 'GitLab' } : null` in
  // pull-request-row-presentation.ts, which drew a TanStack Source row as a GitHub one.
  it('marks a TanStack Source pull request and numbers it as GitHub does', () => {
    const source = pageRow(7, {
      repository: {
        provider: 'tanstack-source',
        host: 'source.tanstack.com',
        owner: 'acme',
        repository: 'jotter',
      },
    })
    const { button } = renderRow(source)
    expect(button).toHaveTextContent('Open pull request: Request 7')
    expect(button).toHaveTextContent('acme/jotter #7')
    expect(within(button).getByTitle('TanStack Source, source.tanstack.com')).toHaveTextContent(
      'SRC',
    )
  })

  // Failed against the one truncating span in PullRequestRow.tsx RowPlace, which cut a long
  // repository and the number with it, so two rows of one repository looked alike at 760.
  it('lets a long repository give way, never the number', () => {
    const long = pageRow(7, {
      repository: {
        provider: 'github',
        host: 'github.com',
        owner: 'acme',
        repository: 'a'.repeat(80),
      },
    })
    const { button } = renderRow(long)
    const number = within(button).getByText('#7')
    expect(number.closest('.truncate')).toBeNull()
    expect(within(button).getByText(`acme/${'a'.repeat(80)}`)).toHaveClass('truncate')
    expect(within(button).getByTitle(`acme/${'a'.repeat(80)}#7`)).toContainElement(number)
  })

  // Failed against the mark's className in PullRequestRow.tsx RowPlace, whose text-xs line (16px)
  // and borders made a GL or SRC row 2px taller than a GitHub row beside it (jsdom has no layout).
  it("fits the host's mark in the line, so a marked row is a GitHub row's height", () => {
    const { button } = renderRow(
      pageRow(7, {
        repository: { provider: 'gitlab', host: 'gitlab.com', owner: 'acme', repository: 'app' },
      }),
    )
    expect(within(button).getByTitle('GitLab, gitlab.com')).toHaveClass('leading-3.5')
  })

  // The design draws a badge on every row: GH, GL or SRC.
  it('badges GitHub as GH, as the design draws every host', () => {
    const { button } = renderRow()
    expect(within(button).getByTitle('GitHub, github.com')).toHaveTextContent('GH')
    expect(button).toHaveTextContent('Open pull request')
  })

  it('counts the checks as "passed/total", "N failed" or "running" from the host’s counts', () => {
    const { button } = renderRow(
      pageRow(7, { checksCounts: { passed: 7, failed: 0, pending: 0, total: 7 } }),
    )
    expect(within(button).getByTitle('7 of 7 checks passed')).toHaveTextContent('7/7')
    expect(within(button).getByTitle('7 of 7 checks passed')).toHaveClass('text-success')
    // Drawn as "7/7", heard as "7 of 7 checks passed".
    expect(within(button).getByText('7/7')).toHaveAttribute('aria-hidden', 'true')
    expect(
      within(button).getByText('7 of 7 checks passed', { selector: 'span.sr-only' }),
    ).toBeTruthy()
  })

  it.each([
    [{ passed: 4, failed: 2, pending: 1, total: 7 }, '2 failed', 'text-error-text'],
    [{ passed: 4, failed: 0, pending: 3, total: 7 }, 'running', 'text-warning'],
  ])('says %j as "%s"', (checksCounts, text, tone) => {
    const { button } = renderRow(pageRow(7, { checksCounts }))
    const checks = within(button).getByTitle(/checks (failed|running)$/)
    expect(checks).toHaveTextContent(text)
    expect(checks).toHaveClass(tone)
  })

  it('falls back to the checks glyph for a host that gives no counts', () => {
    const { button } = renderRow(pageRow(7, { checksState: 'failing' }))
    expect(within(button).getByTitle('Checks fail')).toHaveClass('text-error-text')
    expect(button).not.toHaveTextContent('failed')
  })

  it('shows the comment count, and nothing for none', () => {
    const { button } = renderRow(pageRow(7, { commentCount: 4 }))
    expect(within(button).getByTitle('4 comments')).toHaveTextContent('4')
    cleanup()
    const none = renderRow(pageRow(7, { commentCount: 0 }))
    expect(within(none.button).queryByTitle(/comment/)).toBeNull()
  })

  it('names a draft and a merged request in the meta line', () => {
    const { button } = renderRow(pageRow(7, { state: 'draft' }))
    expect(button).toHaveTextContent('Draft')
    cleanup()
    const merged = renderRow(pageRow(7, { state: 'merged' }))
    expect(merged.button).toHaveTextContent('Merged')
  })

  it('shows no Sessions line when no Session links the request', () => {
    renderRow()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
})

describe('the Sessions that link a row (story 37)', () => {
  it('words the count and the watching', () => {
    expect(linkedSessionsLabel([session('a')])).toBe('1 session')
    expect(linkedSessionsLabel([session('a', { watching: true })])).toBe('watched by 1 session')
    expect(linkedSessionsLabel([session('a'), session('b', { watching: true })])).toBe(
      '2 sessions, 1 watching',
    )
    expect(
      linkedSessionsLabel([session('a', { watching: true }), session('b', { watching: true })]),
    ).toBe('watched by 2 sessions')
  })

  it('opens the one Session at once, without opening the request', () => {
    const { onOpen } = renderRow(pageRow(7), [session('a', { watching: true })])

    fireEvent.click(screen.getByRole('button', { name: 'watched by 1 session: open Session a' }))

    expect(navigateMock).toHaveBeenCalledWith({
      to: '/sessions/$sessionId',
      params: { sessionId: 'a' },
    })
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('lists several in a menu, and opens the one chosen', () => {
    renderRow(pageRow(7), [session('a'), session('b', { watching: true })])

    fireEvent.click(screen.getByRole('button', { name: '2 sessions, 1 watching' }))
    const menu = screen.getByRole('menu', { name: 'Linked sessions' })
    expect(menu).toHaveAttribute('popover', 'manual')
    const items = within(menu).getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Session a', 'Session b'])
    expect(within(items[1] ?? menu).getByRole('img', { name: 'Watching' })).toBeTruthy()

    fireEvent.click(items[1] ?? menu)
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/sessions/$sessionId',
      params: { sessionId: 'b' },
    })
  })

  it('keeps the list one Tab stop: the Sessions control follows its row', () => {
    render(
      <PullRequestRow
        row={pageRow(7)}
        selected={false}
        otherOpen={false}
        tabbable={false}
        linked={[session('a')]}
        onOpen={vi.fn()}
        onFocus={vi.fn()}
      />,
    )
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAttribute('tabIndex', '-1')
    }
  })
})
