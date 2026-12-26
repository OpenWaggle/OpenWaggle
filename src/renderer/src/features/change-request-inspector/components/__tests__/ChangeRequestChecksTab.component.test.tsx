import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { retryTime } from '../../model/change-request-time'
import { ChangeRequestChecksTab } from '../ChangeRequestChecksTab'
import type { InspectorContext } from '../inspector-links'
import { answerReads, inspectorApi, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const CONTEXT: InspectorContext = {
  ownerKey: 'session-a',
  provider: 'github',
  terminal: null,
  onRecheck: () => undefined,
}

const CHECKS: ChangeRequestCheck[] = [
  { id: '1', name: 'Typecheck', status: 'passed', url: null, required: true },
  {
    id: '2',
    name: 'Unit',
    status: 'failed',
    url: 'https://github.com/o/r/runs/2',
    required: true,
    description: 'worktree.test.ts › keeps a nested stash\nexpected kept, received removed',
    startedAt: '2026-12-22T10:00:00Z',
    completedAt: '2026-12-22T10:03:12Z',
  },
  { id: '3', name: 'Docs', status: 'skipped', url: null },
  { id: '4', name: 'Build', status: 'pending', url: null, startedAt: '2026-12-22T10:00:00Z' },
  { id: '5', name: 'Lint', status: 'cancelled', url: null },
]

function showChecks() {
  return renderWithQueryClient(<ChangeRequestChecksTab url={REQUEST_URL} context={CONTEXT} />)
}

describe('the Checks tab', () => {
  beforeEach(() => {
    resetInspectorApi()
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, browserLinkTarget: 'system' },
      isLoaded: true,
    })
  })

  it('groups the checks failed first and reads a failed one whole', async () => {
    answerReads({
      checks: {
        ok: true,
        value: {
          headCommit: 'abcdef1234567890',
          state: 'failing',
          checks: CHECKS,
          truncated: true,
        },
      },
    })
    const user = userEvent.setup()
    showChecks()

    const groups = await screen.findAllByRole('heading', { level: 3 })
    expect(groups.map((heading) => heading.textContent)).toEqual([
      'Failed · 2',
      'Running · 1',
      'Passed · 1',
      'Skipped · 1',
    ])
    const failed = within(screen.getByRole('region', { name: 'Failed · 2' }))
    expect(failed.getByText(/expected kept, received removed/u)).toBeInTheDocument()
    expect(failed.getByText('3m 12s')).toBeInTheDocument()
    expect(failed.getByText('Required')).toBeInTheDocument()
    expect(failed.getByText('Cancelled')).toBeInTheDocument()
    expect(screen.getByText('On abcdef123456')).toBeInTheDocument()
    expect(screen.getByText(/GitHub has more checks than OpenWaggle read/u)).toBeInTheDocument()

    await user.click(failed.getByRole('button', { name: 'Open “Unit” on GitHub' }))
    await waitFor(() =>
      expect(inspectorApi.openExternal).toHaveBeenCalledWith('https://github.com/o/r/runs/2'),
    )
  })

  // Checked against `line-clamp-2` and `@max-lg/check:basis-full` on the check's name in
  // ChangeRequestCheckRow.tsx.
  it('lets a long name take two lines, whole in its title, its marks under it when narrow', async () => {
    const name = 'CI / Node Integration Tests (2/2)'
    answerReads({
      checks: {
        ok: true,
        value: {
          headCommit: 'abcdef1234567890',
          state: 'passing',
          checks: [{ id: '6', name, status: 'passed', url: null, required: true }],
        },
      },
    })
    showChecks()

    const shown = await screen.findByText(name)
    expect(shown).toHaveAttribute('title', name)
    expect(shown).toHaveClass('line-clamp-2', 'break-words')
    expect(shown).not.toHaveClass('truncate')
    expect(shown.parentElement).toContainElement(screen.getByText('Required'))
    // jsdom draws no container query: on a narrow row the name takes the whole line beside the
    // controls, so the marks wrap under it rather than squeeze it.
    expect(shown.closest('li')).toHaveClass('@container/check')
    expect(shown).toHaveClass('@max-lg/check:basis-full')
  })

  // An hour ahead: a rate limit offers Try again only once its time has come.
  const retryAt = Date.now() + 3_600_000
  const failures: [ChangeRequestFailure, string, boolean][] = [
    [
      { ok: false, code: 'not-authenticated', message: 'x' },
      'OpenWaggle is not signed in to GitHub, so it cannot read the checks.',
      true,
    ],
    [
      { ok: false, code: 'not-found', message: 'x' },
      'GitHub did not find this pull request, or the account OpenWaggle uses cannot see it.',
      true,
    ],
    [
      { ok: false, code: 'rate-limited', message: 'x', retryAt },
      `GitHub is limiting how often OpenWaggle reads. Try again after ${retryTime(retryAt)}.`,
      false,
    ],
    [
      { ok: false, code: 'unsupported', message: 'x' },
      'OpenWaggle cannot read the checks of a pull request on this host yet.',
      false,
    ],
    [
      { ok: false, code: 'unknown', message: 'The host timed out.' },
      'Could not read the checks.',
      true,
    ],
  ]

  it.each(failures)('says why a read failed: %j', async (failure, sentence, retryable) => {
    answerReads({ checks: failure })
    showChecks()

    expect(await screen.findByRole('alert')).toHaveTextContent(sentence)
    expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(retryable)
    expect(screen.getByRole('button', { name: 'Read on GitHub' })).toBeInTheDocument()
  })

  it('shows the host message only for an unexplained failure', async () => {
    answerReads({ checks: { ok: false, code: 'unknown', message: 'The host timed out.' } })
    showChecks()
    expect(await screen.findByText('The host timed out.')).toBeInTheDocument()
  })
})
