import type { ChangeRequestPreflightResult } from '@shared/types/git'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  preflightChangeRequest,
  renderComposer,
  setupChangeRequestComposerMocks,
  rerenderComposerAt,
  vcsStatus,
} from './change-request-composer.test-harness'

function readyPreflight(overrides: Partial<ChangeRequestPreflightResult> = {}) {
  const result: ChangeRequestPreflightResult = {
    provider: { id: 'github', host: 'github.com' },
    readiness: {
      ok: true,
      status: { authenticated: true, account: 'mona', host: 'github.com' },
    },
    browserUrl: 'https://github.com/acme/widgets/compare?expand=1',
    plannedHeadRef: 'codex/explore-image-hub-parity',
    ...overrides,
  }
  return result
}

describe('ChangeRequestComposer template state across re-checks and scopes', () => {
  beforeEach(() => {
    setupChangeRequestComposerMocks()
  })

  it('keeps the template, the menu and an open replace prompt while a branch name edit re-checks', async () => {
    const templates = [
      {
        name: 'Default',
        path: '.github/pull_request_template.md',
        body: '## Summary',
        isDefault: true,
      },
      { name: 'Bug fix', path: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md', body: '## Bug' },
    ]
    const recheck = Promise.withResolvers<ChangeRequestPreflightResult>()
    preflightChangeRequest
      .mockResolvedValueOnce(readyPreflight({ templates }))
      .mockReturnValueOnce(recheck.promise)
    renderComposer({ isDefaultRef: true })
    const description = screen.getByLabelText('Description (leave empty to generate)')
    const picker = await screen.findByLabelText('Template')
    await waitFor(() => expect(description).toHaveValue('## Summary'))

    fireEvent.change(description, { target: { value: '## Summary\n\nMy notes' } })
    fireEvent.change(picker, { target: { value: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Replace your description edits')

    fireEvent.change(screen.getByLabelText('New branch name'), {
      target: { value: 'codex/another-branch' },
    })
    await waitFor(() => expect(preflightChangeRequest).toHaveBeenCalledTimes(2))

    // The re-check has not answered: nothing the user sees or typed is lost.
    expect(screen.getByLabelText('Template')).toBeInTheDocument()
    expect(description).toHaveValue('## Summary\n\nMy notes')
    expect(screen.getByRole('alert')).toHaveTextContent('Replace your description edits')

    recheck.resolve(readyPreflight({ templates }))
    await screen.findAllByText('Signed in to GitHub as mona.')
    expect(screen.getByLabelText('Template')).toBeInTheDocument()
    expect(description).toHaveValue('## Summary\n\nMy notes')
  })

  it('clears the menu and an unedited description when a re-check finds no templates', async () => {
    const templates = [
      {
        name: 'Default',
        path: '.github/pull_request_template.md',
        body: '## Summary',
        isDefault: true,
      },
      { name: 'Bug fix', path: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md', body: '## Bug' },
    ]
    preflightChangeRequest
      .mockResolvedValueOnce(readyPreflight({ templates }))
      .mockResolvedValueOnce(readyPreflight())
    renderComposer({ isDefaultRef: true })
    const description = screen.getByLabelText('Description (leave empty to generate)')
    await screen.findByLabelText('Template')
    await waitFor(() => expect(description).toHaveValue('## Summary'))

    fireEvent.change(screen.getByLabelText('New branch name'), {
      target: { value: 'codex/another-branch' },
    })

    await waitFor(() => expect(screen.queryByLabelText('Template')).toBeNull())
    expect(description).toHaveValue('')
  })

  it('does not show the previous repository templates while another working path is checked', async () => {
    const templates = [
      {
        name: 'Alpha repo',
        path: '.github/pull_request_template.md',
        body: '## Alpha body',
        isDefault: true,
      },
      { name: 'Alpha bug', path: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md', body: '## Alpha bug' },
    ]
    const otherRepo = Promise.withResolvers<ChangeRequestPreflightResult>()
    preflightChangeRequest
      .mockResolvedValueOnce(readyPreflight({ templates }))
      .mockReturnValueOnce(otherRepo.promise)
    const mounted = renderComposer({ isDefaultRef: false })
    const description = screen.getByLabelText('Description (leave empty to generate)')
    await screen.findByLabelText('Template')
    await waitFor(() => expect(description).toHaveValue('## Alpha body'))

    rerenderComposerAt(mounted, '/other-project')
    await waitFor(() => expect(preflightChangeRequest).toHaveBeenCalledTimes(2))

    expect(screen.queryByLabelText('Template')).toBeNull()
    expect(screen.queryByText(/Alpha/u)).toBeNull()
    expect(screen.getByLabelText('Description (leave empty to generate)')).toHaveValue('')
  })

  it.each([
    ['another working path', '/other-project', 'github'],
    ['another provider on the same path', '/project', 'gitlab'],
  ] as const)('starts from its own default template for %s', async (_name, path, provider) => {
    const shared = '.github/PULL_REQUEST_TEMPLATE/shared.md'
    const first = [
      {
        name: 'A default',
        path: '.github/pull_request_template.md',
        body: '## A',
        isDefault: true,
      },
      { name: 'Shared', path: shared, body: '## Shared in A' },
    ]
    const second = [
      {
        name: 'B default',
        path: '.github/pull_request_template.md',
        body: '## B',
        isDefault: true,
      },
      { name: 'Shared', path: shared, body: '## Shared in B' },
    ]
    preflightChangeRequest
      .mockResolvedValueOnce(readyPreflight({ templates: first }))
      .mockResolvedValueOnce(readyPreflight({ templates: second }))
    const mounted = renderComposer({ isDefaultRef: false })
    await screen.findByLabelText('Template')
    fireEvent.change(screen.getByLabelText('Template'), { target: { value: shared } })
    fireEvent.change(screen.getByLabelText('Description (leave empty to generate)'), {
      target: { value: 'My notes in A' },
    })

    rerenderComposerAt(mounted, path, provider)

    await waitFor(() =>
      expect(screen.getByLabelText('Description (leave empty to generate)')).toHaveValue('## B'),
    )
    expect(screen.getByLabelText('Template')).toHaveValue('.github/pull_request_template.md')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps the template choice and typed text when the provider becomes known after opening', async () => {
    const templates = [
      {
        name: 'Default',
        path: '.github/pull_request_template.md',
        body: '## Summary',
        isDefault: true,
      },
      { name: 'Bug fix', path: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md', body: '## Bug' },
    ]
    preflightChangeRequest.mockResolvedValue(readyPreflight({ templates }))
    const mounted = renderComposer({ vcs: vcsStatus(null, false) })
    const picker = await screen.findByLabelText('Template')
    fireEvent.change(picker, { target: { value: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md' } })
    fireEvent.change(screen.getByLabelText('Description (leave empty to generate)'), {
      target: { value: '## Bug\n\nMy notes' },
    })

    rerenderComposerAt(mounted, '/project', 'github')
    await screen.findAllByText('Signed in to GitHub as mona.')

    expect(screen.getByLabelText('Description (leave empty to generate)')).toHaveValue(
      '## Bug\n\nMy notes',
    )
    expect(screen.getByLabelText('Template')).toHaveValue(
      '.github/PULL_REQUEST_TEMPLATE/bug_fix.md',
    )
  })
})
