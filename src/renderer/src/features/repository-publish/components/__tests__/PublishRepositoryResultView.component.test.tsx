import type { RepositoryPublishResult } from '@shared/types/repository-publish'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/ipc', () => ({ api: { openExternal: vi.fn(async () => undefined) } }))

import { PublishResultView } from '../PublishRepositoryResultView'

const REPOSITORY = {
  provider: 'gitlab',
  host: 'gitlab.example.test',
  owner: 'mona',
  repository: 'widgets',
} as const

type PartialResult = Extract<RepositoryPublishResult, { readonly status: 'partial-failure' }>

function partial(overrides: Partial<PartialResult>) {
  const result: PartialResult = {
    status: 'partial-failure',
    repository: REPOSITORY,
    webUrl: 'https://gitlab.example.test/mona/widgets',
    cloneUrl: 'https://gitlab.example.test/mona/widgets.git',
    remoteAdded: false,
    remoteName: 'gitlab',
    branch: 'main',
    stage: 'remote-add',
    message: 'Remote "gitlab" already exists.',
    ...overrides,
  }
  return result
}

describe('PublishResultView', () => {
  it('gives the git remote add line when the remote could not be added', () => {
    render(<PublishResultView result={partial({})} onClose={vi.fn()} />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      "git remote add 'gitlab' 'https://gitlab.example.test/mona/widgets.git'",
    )
    expect(screen.getByRole('button', { name: 'Open repository' })).toBeInTheDocument()
  })

  it('gives the git push line when only the push failed', () => {
    render(
      <PublishResultView
        result={partial({ remoteAdded: true, stage: 'push', message: 'rejected' })}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent("git push 'gitlab' 'main'")
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Git pushes with your own Git sign-in (a credential helper or SSH key), not the token saved in Settings.',
    )
  })

  it('says a TanStack Source push uses the saved token or the src sign-in', () => {
    render(
      <PublishResultView
        result={partial({
          remoteAdded: true,
          stage: 'push',
          repository: { ...REPOSITORY, provider: 'tanstack-source', host: 'source.tanstack.com' },
        })}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Git pushes with the token saved in Settings or your src sign-in, else with your own Git sign-in.',
    )
    expect(screen.getByRole('alert')).not.toHaveTextContent('not the token saved in Settings')
  })

  it('single-quotes every word and escapes an embedded quote', () => {
    render(
      <PublishResultView
        result={partial({ remoteAdded: true, stage: 'push', branch: "it's;$(touch x)" })}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      String.raw`git push 'gitlab' 'it'\''s;$(touch x)'`,
    )
  })

  it('offers no command or link for URLs the host did not give', () => {
    render(
      <PublishResultView result={partial({ cloneUrl: null, webUrl: null })} onClose={vi.fn()} />,
    )

    expect(screen.getByRole('alert')).not.toHaveTextContent('git remote add')
    expect(screen.queryByRole('button', { name: /open repository/i })).toBeNull()
  })

  it('reports GitLab internal visibility as internal', () => {
    render(
      <PublishResultView
        result={{
          status: 'published',
          repository: REPOSITORY,
          webUrl: 'https://gitlab.example.test/mona/widgets',
          cloneUrl: 'https://gitlab.example.test/mona/widgets.git',
          remoteName: 'gitlab',
          branch: 'main',
          visibility: 'internal',
        }}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText(/\(internal\)/u)).toBeInTheDocument()
  })

  it('moves keyboard focus to Close when a partial failure replaces the form', () => {
    render(<PublishResultView result={partial({})} onClose={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
  })

  it('moves keyboard focus to Done when the published view replaces the form', () => {
    render(
      <PublishResultView
        result={{
          status: 'published',
          repository: REPOSITORY,
          webUrl: null,
          cloneUrl: 'https://gitlab.example.test/mona/widgets.git',
          remoteName: 'gitlab',
          branch: 'main',
          visibility: 'private',
        }}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus()
  })
})
