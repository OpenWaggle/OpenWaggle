import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { IssueWorkOnButton } from '../IssueWorkOnButton'
import { makeIssueDetail, makePageDetail } from './issues-page.test-utils'

/* "Work on this" for an issue (#702, PR #834): the Session it starts, its seeded composer, the clone. */

const mocks = vi.hoisted(() => ({
  workOnIssue: vi.fn(),
  repositoryClone: vi.fn(),
  selectProjectFolder: vi.fn(),
  getSettings: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    workOnIssue: mocks.workOnIssue,
    repositoryClone: mocks.repositoryClone,
    selectProjectFolder: mocks.selectProjectFolder,
    getSettings: mocks.getSettings,
    onSessionHostEvent: () => () => undefined,
  }),
}))

const URL = 'https://gitlab.example.test/acme/widgets/-/issues/12'
const DETAIL = makeIssueDetail(12, {
  tracker: 'gitlab',
  host: 'gitlab.example.test',
  repository: 'acme/widgets',
  url: URL,
  title: 'Widgets overflow',
  body: 'The grid overflows on narrow screens.',
})
const IN_PROJECT = makePageDetail(DETAIL, { projectPath: '/work/widgets' })
const NOT_A_PROJECT = makePageDetail(DETAIL, { projectPath: null })
const SEED = `Work on #12 Widgets overflow: ${URL}\n\nThe grid overflows on narrow screens.`
const STARTED = { status: 'started', sessionId: 'session-9', projectPath: '/work/widgets' } as const

beforeEach(() => {
  vi.clearAllMocks()
  useUIStore.getState().clearToast()
  useChatStore.getState().setActiveSession(null)
  useComposerStore.getState().reset()
  // A draft context a test opened stays active until another replaces it.
  useComposerStore.setState({ activeDraftContextKey: null, scopedDrafts: {} })
  mocks.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS })
  mocks.repositoryClone.mockResolvedValue({ status: 'ready', fullPath: '/work/repos/widgets' })
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      lastCloneParentDirectory: '/work/repos',
      recentProjects: [],
    },
  })
})

async function renderButton(page: typeof IN_PROJECT, onNotice = vi.fn()) {
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <IssueWorkOnButton page={page} onNotice={onNotice} />
    </QueryClientProvider>,
    '/pages/pull-requests',
  )
  return { ...view, onNotice }
}

describe('IssueWorkOnButton in a project', () => {
  it('starts the Session, opens it, and seeds its composer without sending', async () => {
    const user = userEvent.setup()
    mocks.workOnIssue.mockResolvedValue(STARTED)
    const { router, onNotice } = await renderButton(IN_PROJECT)

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    expect(mocks.workOnIssue).toHaveBeenCalledWith({ url: URL })
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/session-9'))
    expect(useChatStore.getState().activeSessionId).toBe('session-9')
    expect(useComposerStore.getState().activeDraftContextKey).toBe('session:session-9:pending')
    expect(useComposerStore.getState().input).toBe(SEED)
    expect(onNotice).toHaveBeenLastCalledWith(null)
    expect(useUIStore.getState().toastData).toBeNull()
  })

  it('says once, over the Session, what went wrong after it started', async () => {
    const user = userEvent.setup()
    const warning = 'The issue could not be linked to it, so link it from the Session.'
    mocks.workOnIssue.mockResolvedValue({ ...STARTED, warning })
    const { router } = await renderButton(IN_PROJECT)

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/session-9'))
    expect(useUIStore.getState().toastData).toEqual({
      message: warning,
      variant: 'error',
      persistent: true,
    })
  })

  it('reads a refusal as what to do, and opens and seeds nothing', async () => {
    const user = userEvent.setup()
    const message = 'The project folder /work/widgets is missing. Restore the folder, then retry.'
    mocks.workOnIssue.mockResolvedValue({ status: 'refused', reason: 'project-missing', message })
    const { router, onNotice } = await renderButton(IN_PROJECT)

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(message))
    expect(router.state.location.pathname).toBe('/pages/pull-requests')
    expect(useComposerStore.getState().input).toBe('')
    expect(useChatStore.getState().activeSessionId).toBeNull()
  })

  it('reads a failed call as a refusal', async () => {
    const user = userEvent.setup()
    mocks.workOnIssue.mockRejectedValue(new Error('The Session Host is not running.'))
    const { onNotice } = await renderButton(IN_PROJECT)

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    await waitFor(() =>
      expect(onNotice).toHaveBeenLastCalledWith(expect.stringContaining('not running')),
    )
  })

  it('starts one Session for a double click', async () => {
    const user = userEvent.setup()
    let finish: (value: unknown) => void = () => undefined
    mocks.workOnIssue.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    await renderButton(IN_PROJECT)

    const button = screen.getByRole('button', { name: 'Work on this' })
    await user.click(button)
    await user.click(screen.getByRole('button', { name: 'Starting…' }))
    finish(STARTED)

    await waitFor(() => expect(useChatStore.getState().activeSessionId).toBe('session-9'))
    expect(mocks.workOnIssue).toHaveBeenCalledTimes(1)
  })
})

describe('IssueWorkOnButton outside the projects', () => {
  async function openDialog() {
    const user = userEvent.setup()
    const view = await renderButton(NOT_A_PROJECT)
    await user.click(screen.getByRole('button', { name: 'Work on this' }))
    const submit = await screen.findByRole('button', { name: 'Clone and work on this' })
    await waitFor(() => expect(submit).toBeEnabled())
    return { user, submit, ...view }
  }

  it('offers the clone dialog instead of starting a Session', async () => {
    await openDialog()

    expect(mocks.workOnIssue).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toHaveTextContent('acme/widgets')
    expect(screen.getByRole('dialog')).toHaveTextContent('GitLab')
    expect(screen.getByRole('dialog')).toHaveTextContent('Widgets overflow')
    expect(screen.getByLabelText('Parent folder')).toHaveValue('/work/repos')
  })

  it('clones with the Host, then starts the issue Session and seeds its composer', async () => {
    mocks.repositoryClone.mockImplementation((operation: { action: string }) =>
      Promise.resolve(
        operation.action === 'clone'
          ? { ok: true, projectPath: '/work/repos/widgets', cloned: true }
          : { status: 'ready', fullPath: '/work/repos/widgets' },
      ),
    )
    mocks.workOnIssue.mockResolvedValue({ ...STARTED, projectPath: '/work/repos/widgets' })
    const { user, submit, router } = await openDialog()

    await user.click(submit)

    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/session-9'))
    expect(mocks.repositoryClone).toHaveBeenCalledWith({
      action: 'clone',
      operationId: expect.any(String),
      parentDirectory: '/work/repos',
      folderName: 'widgets',
      repository: {
        provider: 'gitlab',
        host: 'gitlab.example.test',
        owner: 'acme',
        repository: 'widgets',
      },
    })
    expect(mocks.workOnIssue).toHaveBeenCalledWith({ url: URL })
    expect(useComposerStore.getState().input).toBe(SEED)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the dialog open with the reason when the clone fails, and starts nothing', async () => {
    mocks.repositoryClone.mockImplementation((operation: { action: string }) =>
      Promise.resolve(
        operation.action === 'clone'
          ? { ok: false, code: 'network', message: 'The host did not answer.' }
          : { status: 'ready', fullPath: '/work/repos/widgets' },
      ),
    )
    const { user, submit } = await openDialog()

    await user.click(submit)

    expect(await screen.findByRole('alert')).toHaveTextContent('The host did not answer.')
    expect(mocks.workOnIssue).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  it('closes the dialog and says why when the Host refuses after the clone', async () => {
    const message = 'acme/widgets is not one of your projects. Add a clone as a project.'
    mocks.repositoryClone.mockImplementation((operation: { action: string }) =>
      Promise.resolve(
        operation.action === 'clone'
          ? { ok: true, projectPath: '/work/repos/widgets', cloned: true }
          : { status: 'ready', fullPath: '/work/repos/widgets' },
      ),
    )
    mocks.workOnIssue.mockResolvedValue({ status: 'refused', reason: 'not-a-project', message })
    const { user, submit, onNotice, router } = await openDialog()

    await user.click(submit)

    await waitFor(() =>
      expect(onNotice).toHaveBeenLastCalledWith(
        `The repository was cloned and added as a project, but the Session could not start. ${message} Try Work on this again.`,
      ),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(router.state.location.pathname).toBe('/pages/pull-requests')
  })

  it('says the repository was cloned when the Host call itself fails after the clone', async () => {
    mocks.repositoryClone.mockImplementation((operation: { action: string }) =>
      Promise.resolve(
        operation.action === 'clone'
          ? { ok: true, projectPath: '/work/repos/widgets', cloned: true }
          : { status: 'ready', fullPath: '/work/repos/widgets' },
      ),
    )
    mocks.workOnIssue.mockRejectedValue(new Error('The Host stopped answering.'))
    const { user, submit, onNotice } = await openDialog()

    await user.click(submit)

    // Failed against the dialog's "Could not clone this repository": it was cloned.
    await waitFor(() =>
      expect(onNotice).toHaveBeenLastCalledWith(
        expect.stringContaining('The repository was cloned and added as a project'),
      ),
    )
    expect(onNotice).toHaveBeenLastCalledWith(
      expect.stringContaining('The Host stopped answering.'),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says so, with no dialog, for a tracker OpenWaggle cannot clone from', async () => {
    const user = userEvent.setup()
    const jira = makeIssueDetail(3, { tracker: 'jira', host: 'jira.example.test' })
    const { onNotice } = await renderButton(makePageDetail(jira, { projectPath: null }))

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    expect(onNotice).toHaveBeenLastCalledWith(expect.stringContaining('cannot clone from jira'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
