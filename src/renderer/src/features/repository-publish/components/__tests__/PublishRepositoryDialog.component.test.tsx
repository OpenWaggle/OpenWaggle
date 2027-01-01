import type {
  RepositoryPublishInspectResult,
  RepositoryPublishResult,
} from '@shared/types/repository-publish'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({
  publishRepository: vi.fn(),
  openExternal: vi.fn(async () => undefined),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    publishRepository: apiMocks.publishRepository,
    openExternal: apiMocks.openExternal,
  },
}))

import { PublishRepositoryDialog } from '../PublishRepositoryDialog'

const READY_INSPECT: RepositoryPublishInspectResult = {
  status: 'ready',
  projectPath: '/work/widgets',
  branch: 'main',
  suggestedName: 'widgets',
  hosts: [
    {
      provider: 'github',
      providerLabel: 'GitHub',
      host: 'github.com',
      remoteName: 'origin',
      owners: [
        { login: 'mona', label: 'mona (Mona)', kind: 'personal' },
        { login: 'acme', label: 'acme', kind: 'organization' },
      ],
    },
    {
      provider: 'gitlab',
      providerLabel: 'GitLab',
      host: 'gitlab.example.test',
      remoteName: 'gitlab',
      owners: [
        { login: 'mona', label: 'mona', kind: 'personal' },
        { login: 'acme/tools', label: 'acme/tools', kind: 'group', namespaceId: 12 },
      ],
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('PublishRepositoryDialog', () => {
  it('loads hosts and owners, validates repo name, warns on public, and publishes successfully', async () => {
    const published: RepositoryPublishResult = {
      status: 'published',
      repository: {
        provider: 'github',
        host: 'github.com',
        owner: 'acme',
        repository: 'my-widgets',
      },
      webUrl: 'https://github.com/acme/my-widgets',
      cloneUrl: 'https://github.com/acme/my-widgets.git',
      remoteName: 'origin',
      branch: 'main',
      visibility: 'public',
    }
    apiMocks.publishRepository.mockResolvedValueOnce(READY_INSPECT).mockResolvedValueOnce(published)

    const onPublished = vi.fn()
    render(
      <PublishRepositoryDialog
        projectPath="/work/widgets"
        onClose={vi.fn()}
        onPublished={onPublished}
      />,
    )

    expect(screen.getByText(/Checking connected hosts/i)).toBeInTheDocument()

    const nameInput = await screen.findByLabelText('Repository name')
    expect(nameInput).toHaveValue('widgets')
    expect(screen.getByRole('radio', { name: 'Private' })).toHaveAttribute('aria-checked', 'true')

    fireEvent.change(nameInput, { target: { value: 'bad name.git' } })
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot end with "\.git"/i)
    expect(screen.getByRole('button', { name: 'Publish repository' })).toBeDisabled()

    fireEvent.change(nameInput, { target: { value: 'my-widgets' } })
    fireEvent.change(screen.getByLabelText('Owner'), { target: { value: 'organization:acme:' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Public' }))
    expect(screen.getByText(/Anyone on github\.com will be able to view/i)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: 'Shared widgets' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Publish repository' }))

    await waitFor(() => {
      expect(screen.getByText(/Published/i)).toBeInTheDocument()
    })
    expect(apiMocks.publishRepository).toHaveBeenLastCalledWith({
      action: 'publish',
      request: {
        projectPath: '/work/widgets',
        provider: 'github',
        host: 'github.com',
        owner: 'acme',
        ownerKind: 'organization',
        name: 'my-widgets',
        visibility: 'public',
        description: 'Shared widgets',
      },
    })
    expect(onPublished).toHaveBeenCalledWith(published)

    fireEvent.click(screen.getByRole('button', { name: 'Open repository' }))
    expect(apiMocks.openExternal).toHaveBeenCalledWith('https://github.com/acme/my-widgets')
  })

  it('keeps the form editable on refusal and shows partial failure with created repo link', async () => {
    apiMocks.publishRepository
      .mockResolvedValueOnce(READY_INSPECT)
      .mockResolvedValueOnce({
        status: 'failed',
        code: 'already-exists',
        message: 'Repository mona/widgets already exists.',
      } satisfies RepositoryPublishResult)
      .mockResolvedValueOnce({
        status: 'partial-failure',
        repository: {
          provider: 'github',
          host: 'github.com',
          owner: 'mona',
          repository: 'widgets-2',
        },
        webUrl: 'https://github.com/mona/widgets-2',
        cloneUrl: 'https://github.com/mona/widgets-2.git',
        remoteAdded: true,
        remoteName: 'origin',
        branch: 'main',
        stage: 'push',
        message: 'remote: push rejected',
      } satisfies RepositoryPublishResult)

    render(<PublishRepositoryDialog projectPath="/work/widgets" onClose={vi.fn()} />)

    const nameInput = await screen.findByLabelText('Repository name')
    fireEvent.click(screen.getByRole('button', { name: 'Publish repository' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/already exists/i)

    fireEvent.change(nameInput, { target: { value: 'widgets-2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Publish repository' }))

    const partialAlert = await screen.findByRole('alert')
    expect(partialAlert).toHaveTextContent(/widgets-2/)
    expect(partialAlert).toHaveTextContent(/Remote "origin" is configured/i)
    expect(partialAlert).toHaveTextContent(/push rejected/i)

    fireEvent.click(screen.getByRole('button', { name: 'Open created repository' }))
    expect(apiMocks.openExternal).toHaveBeenCalledWith('https://github.com/mona/widgets-2')
  })

  it('shows unavailable reason when local repository has no commits', async () => {
    apiMocks.publishRepository.mockResolvedValueOnce({
      status: 'unavailable',
      reason: 'no-commits',
      message: 'Make at least one commit before publishing this repository.',
      projectPath: '/work/widgets',
    } satisfies RepositoryPublishInspectResult)

    render(<PublishRepositoryDialog projectPath="/work/widgets" onClose={vi.fn()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(/at least one commit/i)
  })
})
