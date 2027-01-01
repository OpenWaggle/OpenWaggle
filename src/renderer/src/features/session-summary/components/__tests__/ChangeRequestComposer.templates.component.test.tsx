import type { ChangeRequestPreflightResult } from '@shared/types/git'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  openExternal,
  preflightChangeRequest,
  renderComposer,
  runStackedGitAction,
  setupChangeRequestComposerMocks,
  rerenderComposerAt,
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

describe('ChangeRequestComposer templates and writing conventions', () => {
  beforeEach(() => {
    setupChangeRequestComposerMocks()
  })

  it('auto-prefills description when a single template is found and submits it', async () => {
    preflightChangeRequest.mockResolvedValue(
      readyPreflight({
        templates: [
          {
            name: 'Default',
            path: '.github/pull_request_template.md',
            body: '## Summary\n\n## Validation',
            isDefault: true,
          },
        ],
      }),
    )

    renderComposer({ gitStatus: null, isDefaultRef: false })

    const description = screen.getByLabelText('Description (leave empty to generate)')
    await waitFor(() => expect(description).toHaveValue('## Summary\n\n## Validation'))
    expect(screen.queryByLabelText('Template')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Create PR' }))

    await waitFor(() =>
      expect(runStackedGitAction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          changeRequestBody: '## Summary\n\n## Validation',
        }),
      ),
    )
  })

  it('never overwrites text the user already typed before preflight resolves', async () => {
    const deferred = Promise.withResolvers<ChangeRequestPreflightResult>()
    preflightChangeRequest.mockReturnValue(deferred.promise)

    renderComposer({ gitStatus: null, isDefaultRef: false })
    const description = screen.getByLabelText('Description (leave empty to generate)')
    fireEvent.change(description, { target: { value: 'My already-typed summary' } })

    deferred.resolve(
      readyPreflight({
        templates: [
          {
            name: 'Default',
            path: '.github/pull_request_template.md',
            body: '## Template body that must not overwrite',
            isDefault: true,
          },
        ],
      }),
    )

    await screen.findAllByText('Signed in to GitHub as mona.')
    expect(description).toHaveValue('My already-typed summary')
  })

  it('renders a template picker for multiple templates and confirms before replacing manual edits', async () => {
    preflightChangeRequest.mockResolvedValue(
      readyPreflight({
        templates: [
          {
            name: 'Bug fix',
            path: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md',
            body: '## Bug\n\nRepro steps',
          },
          {
            name: 'Feature',
            path: '.github/PULL_REQUEST_TEMPLATE/feature.md',
            body: '## Feature\n\nMotivation',
          },
        ],
      }),
    )

    renderComposer({ gitStatus: null, isDefaultRef: false })

    const picker = await screen.findByLabelText('Template')
    const description = screen.getByLabelText('Description (leave empty to generate)')
    expect(picker).toHaveValue('')
    expect(description).toHaveValue('')

    // Untouched switching replaces immediately.
    fireEvent.change(picker, { target: { value: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md' } })
    expect(description).toHaveValue('## Bug\n\nRepro steps')

    fireEvent.change(picker, { target: { value: '.github/PULL_REQUEST_TEMPLATE/feature.md' } })
    expect(description).toHaveValue('## Feature\n\nMotivation')

    // After manual edits, switching asks for confirmation without clobbering.
    fireEvent.change(description, { target: { value: '## Feature\n\nCustom user notes' } })
    fireEvent.change(picker, { target: { value: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md' } })

    expect(description).toHaveValue('## Feature\n\nCustom user notes')
    expect(screen.getByText('Replace your description edits with "Bug fix"?')).toBeInTheDocument()
    const cancelButton = screen.getByRole('button', { name: 'Cancel' })
    expect(cancelButton).toHaveFocus()

    // Cancelling preserves manual edits and returns focus to the picker.
    fireEvent.click(cancelButton)
    expect(description).toHaveValue('## Feature\n\nCustom user notes')
    expect(picker).toHaveFocus()

    // Confirming applies the new template.
    fireEvent.change(picker, { target: { value: '.github/PULL_REQUEST_TEMPLATE/bug_fix.md' } })
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    expect(description).toHaveValue('## Bug\n\nRepro steps')
  })

  it('displays Conventional Commits title hint and repository writing conventions', async () => {
    preflightChangeRequest.mockResolvedValue(
      readyPreflight({
        writingConventions: {
          titleStyle: 'conventional-commits',
          titleStyleSource: 'scripts/check-conventional-commits.ts',
          guidance: [
            {
              source: 'CONTRIBUTING.md',
              summary: 'Pull Requests: Keep PR titles concise and describe verification steps.',
            },
          ],
        },
      }),
    )

    renderComposer({ gitStatus: null, isDefaultRef: false })

    expect(await screen.findByText(/Use a Conventional Commit title/u)).toBeInTheDocument()
    expect(screen.getByText('scripts/check-conventional-commits.ts')).toBeInTheDocument()
    expect(screen.getByLabelText('Repository writing conventions')).toBeInTheDocument()
    expect(
      screen.getByText('Pull Requests: Keep PR titles concise and describe verification steps.'),
    ).toBeInTheDocument()
  })

  it.each([
    ['carries a short template in the browser page address', '## Summary', true],
    [
      'leaves a long template out of the browser page address',
      `## Summary\n${'é'.repeat(6_000)}`,
      false,
    ],
  ])('%s', async (_name, body, carried) => {
    preflightChangeRequest.mockResolvedValue(
      readyPreflight({
        templates: [
          { name: 'Default', path: '.github/pull_request_template.md', body, isDefault: true },
        ],
      }),
    )
    renderComposer({ gitStatus: null, isDefaultRef: false })
    const description = screen.getByLabelText('Description (leave empty to generate)')
    await waitFor(() => expect(description).toHaveValue(body))

    fireEvent.click(screen.getByRole('button', { name: 'Open PR in browser' }))

    await waitFor(() => expect(openExternal).toHaveBeenCalledTimes(1))
    const opened = String(openExternal.mock.calls[0]?.[0])
    expect(opened.length).toBeLessThan(8_100)
    // Left out, the address keeps the preflight's own text: the generated summary.
    const addressBody = new URL(opened).searchParams.get('body') ?? ''
    if (carried) expect(addressBody).toBe(body)
    else expect(addressBody).toContain('Explore image hub parity')
    expect(addressBody.includes('é')).toBe(false)
    expect(opened.startsWith('https://github.com/acme/widgets/compare')).toBe(true)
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
})
