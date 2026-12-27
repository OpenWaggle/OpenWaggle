import type { VcsStatus } from '@shared/types/git'
import { fireEvent, render, screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestLinkRow, type ChangeRequestOpener } from '../ChangeRequestLinkRow'
import { WorkspaceSummarySection } from '../SessionSummarySections'

vi.mock('@/shared/lib/ipc', () => ({ api: { configureSourceControl: vi.fn() } }))

function opener(destination: ChangeRequestOpener['destination'] = 'inspector') {
  return {
    destination,
    openInInspector: vi.fn<(url: string) => void>(),
    openOnWebsite: vi.fn<(url: string) => void>(),
  } satisfies ChangeRequestOpener
}

const EXISTING_REQUEST = {
  title: 'Lifecycle',
  url: 'https://github.com/o/r/pull/7',
  baseRef: 'main',
  headRef: 'feature',
  state: 'open',
} as const

const GITHUB_STATUS = fromPartial<VcsStatus>({
  isRepo: true,
  sourceControlProvider: { id: 'github', host: 'github.com' },
  sourceControlAttention: null,
  sourceControlRepositoryUrl: 'https://github.com/o/r',
  changeRequestAttention: null,
  changeRequest: null,
})

function input(
  remoteVcsState: 'loading' | 'loaded' | 'error' | 'unavailable',
  onCreateChangeRequest = vi.fn(),
  onRefreshVcsStatus = vi.fn(),
  changeRequestOpener: ChangeRequestOpener = opener(),
) {
  return {
    expanded: true,
    workspaceKind: 'local' as const,
    workingPath: null,
    gitStatus: null,
    vcsStatus: GITHUB_STATUS,
    remoteVcsState,
    localVcsState: 'loaded' as const,
    branches: [],
    branchBusy: false,
    branchError: null,
    onExpandedChange: vi.fn(),
    onOpenDiff: vi.fn(),
    onCreateChangeRequest,
    changeRequestOpener,
    sourceControlTerminal: null,
    onToggleTerminal: vi.fn(),
    onRefreshBranches: vi.fn(),
    onRefreshVcsStatus,
    onRecheckSourceControl: vi.fn(async () => undefined),
    onSelectBranch: vi.fn().mockResolvedValue(true),
    onCreateBranch: vi.fn().mockResolvedValue(true),
    quickAction: {
      kind: 'show_hint' as const,
      label: 'Commit or push',
      disabled: true,
      hint: 'Unavailable',
    },
    onQuickAction: vi.fn(),
  }
}

describe('Session Summary change request rows', () => {
  it('leaves the branch request to the linked rows and offers no creation', () => {
    render(
      <WorkspaceSummarySection
        input={{
          ...input('loaded'),
          vcsStatus: { ...GITHUB_STATUS, changeRequest: EXISTING_REQUEST },
        }}
      />,
    )

    expect(screen.queryByRole('button', { name: 'View PR' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()
  })

  it('opens a request in the inspector by default and the website on request', () => {
    const open = opener('inspector')
    render(
      <ChangeRequestLinkRow
        label="View PR"
        url={EXISTING_REQUEST.url}
        remote={{ id: 'github', host: 'github.com' }}
        opener={open}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'View PR' }))
    expect(open.openInInspector).toHaveBeenCalledWith('https://github.com/o/r/pull/7')
    fireEvent.click(screen.getByRole('button', { name: 'Open on GitHub' }))
    fireEvent.click(screen.getByRole('button', { name: 'View PR' }), { metaKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'View PR' }), { ctrlKey: true })
    expect(open.openOnWebsite).toHaveBeenCalledTimes(3)
    expect(open.openInInspector).toHaveBeenCalledOnce()
  })

  it('flips both actions when the provider website is the open destination', () => {
    const open = opener('website')
    const url = 'https://gitlab.com/o/r/-/merge_requests/3'
    render(
      <ChangeRequestLinkRow
        label="View MR"
        url={url}
        remote={{ id: 'gitlab', host: 'gitlab.com' }}
        opener={open}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'View MR' }))
    expect(open.openOnWebsite).toHaveBeenCalledWith(url)
    fireEvent.click(screen.getByRole('button', { name: 'Open in OpenWaggle' }))
    fireEvent.click(screen.getByRole('button', { name: 'View MR' }), { ctrlKey: true })
    expect(open.openInInspector).toHaveBeenCalledTimes(2)
    expect(open.openOnWebsite).toHaveBeenCalledOnce()
  })

  it('names the provider of a request that lives on another host', () => {
    const open = opener('inspector')
    const url = 'https://gitlab.com/o/r/-/merge_requests/9'
    render(
      <ChangeRequestLinkRow
        label="Upstream request"
        url={url}
        remote={{ id: 'github', host: 'github.com' }}
        opener={open}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open on GitLab' }))
    expect(open.openOnWebsite).toHaveBeenCalledWith(url)
  })

  // Failed against urlHost in change-request-attention.ts, which dropped the port, so a remote on
  // :8443 never matched its own request and the row fell back to the address's host.
  it("names the remote's provider for a request on the remote's host and port", () => {
    const open = opener('inspector')
    render(
      <ChangeRequestLinkRow
        label="Change request"
        url="https://git.corp.example:8443/o/r/-/merge_requests/9"
        remote={{ id: 'gitlab', host: 'git.corp.example:8443' }}
        opener={open}
      />,
    )

    expect(screen.getByRole('button', { name: 'Open on GitLab' })).toBeInTheDocument()
  })

  it('shows a source-control attention row even before a provider is known', () => {
    renderWithQueryClient(
      <WorkspaceSummarySection
        input={{
          ...input('loaded'),
          vcsStatus: fromPartial<VcsStatus>({
            ...GITHUB_STATUS,
            sourceControlProvider: null,
            sourceControlAttention: { kind: 'choose-provider', host: 'git.corp.example' },
          }),
        }}
      />,
    )

    expect(
      screen.getByText('Is git.corp.example GitHub, GitLab or TanStack Source?'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()
  })

  it('shows why the remote cannot find change requests instead of offering creation', () => {
    renderWithQueryClient(
      <WorkspaceSummarySection
        input={{
          ...input('loaded'),
          vcsStatus: fromPartial<VcsStatus>({
            ...GITHUB_STATUS,
            changeRequestAttention: {
              kind: 'not-signed-in',
              provider: 'github',
              host: 'github.com',
              cli: 'gh',
              environmentTokenIgnored: false,
              ignoredTokenVariables: [],
            },
          }),
        }}
      />,
    )

    expect(screen.getByText('Not signed in to github.com')).toBeInTheDocument()
    expect(
      screen.getByText(
        'env -u GITHUB_TOKEN -u GH_TOKEN -u GITHUB_ENTERPRISE_TOKEN -u GH_ENTERPRISE_TOKEN gh auth login --hostname github.com',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()
  })

  it('links the repository site from an attention row', () => {
    renderWithQueryClient(
      <WorkspaceSummarySection
        input={{
          ...input('loaded'),
          vcsStatus: fromPartial<VcsStatus>({
            ...GITHUB_STATUS,
            sourceControlProvider: null,
            sourceControlAttention: { kind: 'choose-provider', host: 'git.corp.example' },
            sourceControlRepositoryUrl: 'https://git.corp.example/o/r',
          }),
        }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Open on git.corp.example' })).toBeInTheDocument()
  })
})
