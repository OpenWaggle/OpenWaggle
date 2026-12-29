import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { safeMarkdownSanitizeSchema } from '@/shared/lib/markdown-safety'
import { resetFailedFaviconHostsForTests } from '@/shared/ui/icons/WebsiteFavicon'
import { chatMarkdownSanitizeSchema } from '../../lib/chat-markdown-safety'
import { ChatDisplayPathProvider } from '../ChatDisplayPathContext'
import { StreamingText } from '../StreamingText'

const syntaxMocks = vi.hoisted(() => ({
  highlight: vi.fn(async (input?: { source: string; language: string; theme: string }) => ({
    status: 'plain-text' as const,
    language: input?.language ?? 'text',
    theme: input?.theme ?? 'dark-plus',
    lines: (input?.source ?? '').split('\n').map((line: string) => [{ content: line }]),
    elapsedMs: 0,
  })),
}))

const ipcMocks = vi.hoisted(() => ({
  fetchFavicon: vi.fn<(origin: string) => Promise<string | null>>(async () => null),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    fetchFavicon: ipcMocks.fetchFavicon,
  },
}))

vi.mock('@/shared/lib/syntax/syntax-service', () => ({
  syntaxService: { highlight: syntaxMocks.highlight },
}))

describe('StreamingText conversation link and file icons', () => {
  beforeEach(() => {
    syntaxMocks.highlight.mockClear()
    ipcMocks.fetchFavicon.mockReset()
    ipcMocks.fetchFavicon.mockResolvedValue(null)
    resetFailedFaviconHostsForTests()
  })

  afterEach(() => {
    usePreferencesStore.setState((state) => ({
      settings: {
        ...state.settings,
        sourceControlHostProviders: {},
        sourceControlDetectedHostProviders: {},
      },
    }))
  })

  it('renders brand SVGs for known source-control hosts and preserves change-request markers', () => {
    const { container } = render(
      <StreamingText
        text={[
          '[PR 784](https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/784)',
          '[PR 780](https://github.com/OpenWaggle/OpenWaggle/pull/780)',
          '[MR !12](https://gitlab.com/acme/app/-/merge_requests/12)',
        ].join(' ')}
      />,
    )

    expect(container.querySelector('[data-brand-icon="tanstack-source"]')).not.toBeNull()
    expect(container.querySelector('[data-brand-icon="github"]')).not.toBeNull()
    expect(container.querySelector('[data-brand-icon="gitlab"]')).not.toBeNull()
    expect(container.querySelectorAll('img')).toHaveLength(0)

    const prLink = screen.getByRole('link', { name: 'PR 784' })
    expect(prLink).toHaveAttribute('data-change-request-link', 'true')
  })

  it('renders a website favicon for public hosts, falls back to Globe on error, and skips private hosts', () => {
    const { container } = render(
      <StreamingText text="[TanStack](https://tanstack.com/router) [Local](http://localhost:5173)" />,
    )

    const favicon = container.querySelector('img[data-website-favicon="tanstack.com"]')
    expect(favicon).not.toBeNull()
    expect(favicon?.getAttribute('src')).toContain('https://t2.gstatic.com/faviconV2')
    expect(favicon?.getAttribute('src')).toContain('nfrp=2')
    // Private/loopback hosts render the Globe icon directly without issuing a network request.
    expect(container.querySelectorAll('[data-favicon-fallback="globe"]')).toHaveLength(1)

    if (favicon) fireEvent.error(favicon)
    expect(container.querySelector('img[data-website-favicon="tanstack.com"]')).toBeNull()
    expect(container.querySelectorAll('[data-favicon-fallback="globe"]')).toHaveLength(2)
  })

  it('renders file links with file-type icons, disambiguated parent suffixes, and opens workspace files', () => {
    const openWorkspaceFile = vi.fn()
    const { container } = render(
      <ChatDisplayPathProvider
        projectPath="/repo"
        worktreePath={null}
        workingPath="/repo"
        onOpenWorkspaceFile={openWorkspaceFile}
      >
        <StreamingText
          text={[
            'Check [ready.ts](file:///repo/scripts/pr/ready.ts#L42),',
            '[SKILL.md](.agents/skills/ready/SKILL.md),',
            '[SKILL.md](OpenWaggle/ready/SKILL.md),',
            'and [the gate](scripts/pr/ready.ts).',
          ].join(' ')}
        />
      </ChatDisplayPathProvider>,
    )

    const readyLink = screen.getByRole('link', { name: 'ready.ts · L42' })
    expect(readyLink.querySelector('[data-file-icon="typescript"]')).not.toBeNull()
    expect(screen.getByRole('link', { name: 'SKILL.md · skills/ready' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'SKILL.md · OpenWaggle/ready' })).toBeInTheDocument()

    const customLabelLink = screen.getByRole('link', { name: 'the gate' })
    expect(customLabelLink.querySelector('[data-file-icon="typescript"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-file-icon="markdown"]')).toHaveLength(2)

    fireEvent.click(readyLink)
    expect(openWorkspaceFile).toHaveBeenCalledExactlyOnceWith('scripts/pr/ready.ts', 42)
  })

  it('adds file-type icons to inline code file paths and opens them while leaving plain code alone', () => {
    const openWorkspaceFile = vi.fn()
    const { container } = render(
      <ChatDisplayPathProvider
        projectPath="/repo"
        worktreePath={null}
        workingPath="/repo"
        onOpenWorkspaceFile={openWorkspaceFile}
      >
        <StreamingText text="Edit `scripts/pr/ready.ts:18`, keep `text-2xs` and `github/main` plain." />
      </ChatDisplayPathProvider>,
    )

    const fileCode = container.querySelector('code[data-file-code="scripts/pr/ready.ts"]')
    expect(fileCode).not.toBeNull()
    expect(fileCode?.textContent).toBe('scripts/pr/ready.ts:18')
    expect(fileCode?.querySelector('[data-file-icon="typescript"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-file-icon]')).toHaveLength(1)

    const fileCodeLink = fileCode?.closest('a')
    expect(fileCodeLink).not.toBeNull()
    if (fileCodeLink) fireEvent.click(fileCodeLink)
    expect(openWorkspaceFile).toHaveBeenCalledExactlyOnceWith('scripts/pr/ready.ts', 18)
  })

  it.each([
    ['streaming', true],
    ['settled', false],
  ])(
    'renders file, web, and Session link icons in %s mode while blocking unsafe schemes',
    (_label, isStreaming) => {
      const { container } = render(
        <ChatDisplayPathProvider projectPath="/repo" worktreePath={null} workingPath="/repo">
          <StreamingText
            isStreaming={isStreaming}
            text={[
              'First block: [ready.ts](scripts/pr/ready.ts) and [GitHub](https://github.com/OpenWaggle/OpenWaggle).',
              '',
              'Tail: [worker](openwaggle://sessions/session-9) and [bad](javascript:alert(1)).',
            ].join('\n')}
          />
        </ChatDisplayPathProvider>,
      )

      expect(screen.getByRole('link', { name: 'ready.ts' })).toBeInTheDocument()
      expect(container.querySelector('[data-file-icon="typescript"]')).not.toBeNull()
      expect(container.querySelector('[data-brand-icon="github"]')).not.toBeNull()
      expect(screen.getByRole('link', { name: 'worker' })).toHaveAttribute(
        'href',
        'openwaggle://sessions/session-9',
      )
      expect(screen.queryByRole('link', { name: 'bad' })).toBeNull()
    },
  )

  it('disambiguates reference-style file links while ignoring fenced code examples', () => {
    render(
      <ChatDisplayPathProvider projectPath="/repo" worktreePath={null} workingPath="/repo">
        <StreamingText
          text={[
            'Compare [SKILL.md][ready-skill] and [SKILL.md][pr-skill], plus [ready.ts](scripts/pr/ready.ts).',
            '',
            '```md',
            '[ready.ts](other/dir/ready.ts)',
            '```',
            '',
            '[ready-skill]: .agents/skills/ready/SKILL.md',
            '[pr-skill]: .agents/skills/pr/SKILL.md',
          ].join('\n')}
        />
      </ChatDisplayPathProvider>,
    )

    expect(screen.getByRole('link', { name: 'SKILL.md · skills/ready' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'SKILL.md · skills/pr' })).toBeInTheDocument()
    // Fenced code example `other/dir/ready.ts` must not trigger spurious disambiguation.
    expect(screen.getByRole('link', { name: 'ready.ts' })).toBeInTheDocument()
  })

  it('keeps file: protocol isolated to conversation markdown and blocked in shared safe schema', () => {
    expect(chatMarkdownSanitizeSchema.protocols?.href).toContain('file')
    expect(safeMarkdownSanitizeSchema.protocols?.href).not.toContain('file')
  })

  it('renders brand SVGs for Jira, Confluence, self-hosted GitLab, configured hosts, and dev tools', () => {
    usePreferencesStore.setState((state) => ({
      settings: {
        ...state.settings,
        sourceControlHostProviders: { 'code.acme.internal': 'gitlab' },
      },
    }))

    const { container } = render(
      <StreamingText
        text={[
          '[!413](https://git.corp.internal/team/app/-/merge_requests/413)',
          '[MR 9](https://code.acme.internal/team/app/pulls/9)',
          '[VOY-1747](https://acme.atlassian.net/browse/VOY-1747)',
          '[Runbook](https://acme.atlassian.net/wiki/spaces/ENG/pages/42)',
          '[OW-7](https://linear.app/openwaggle/issue/OW-7)',
          '[Design](https://www.figma.com/design/abc/Spec)',
          '[Thread](https://acme.slack.com/archives/C1/p1)',
        ].join(' ')}
      />,
    )

    expect(container.querySelectorAll('[data-brand-icon="gitlab"]')).toHaveLength(2)
    expect(container.querySelector('[data-brand-icon="jira"]')).not.toBeNull()
    expect(container.querySelector('[data-brand-icon="confluence"]')).not.toBeNull()
    expect(container.querySelector('[data-brand-icon="linear"]')).not.toBeNull()
    expect(container.querySelector('[data-brand-icon="figma"]')).not.toBeNull()
    expect(container.querySelector('[data-brand-icon="slack"]')).not.toBeNull()
    expect(container.querySelectorAll('img')).toHaveLength(0)
  })

  it('fetches direct favicons via main-process IPC for private hosts and public faviconV2 misses', async () => {
    const pngDataUrl = 'data:image/png;base64,iVBORw0KGgo='
    ipcMocks.fetchFavicon.mockImplementation(async (origin: string) =>
      origin === 'http://localhost:5173' || origin === 'https://unindexed.dev' ? pngDataUrl : null,
    )

    const { container } = render(
      <StreamingText text="[Local](http://localhost:5173/app) [Docs](https://unindexed.dev/guide)" />,
    )

    await waitFor(() => {
      const localImg = container.querySelector('img[data-direct-favicon="http://localhost:5173"]')
      expect(localImg?.getAttribute('src')).toBe(pngDataUrl)
    })

    const publicImg = container.querySelector('img[data-website-favicon="unindexed.dev"]')
    expect(publicImg).not.toBeNull()
    if (publicImg) fireEvent.error(publicImg)

    await waitFor(() => {
      const fallbackImg = container.querySelector(
        'img[data-direct-favicon="https://unindexed.dev"]',
      )
      expect(fallbackImg?.getAttribute('src')).toBe(pngDataUrl)
    })

    expect(ipcMocks.fetchFavicon).toHaveBeenCalledWith('http://localhost:5173')
    expect(ipcMocks.fetchFavicon).toHaveBeenCalledWith('https://unindexed.dev')
  })

  it('expires renderer direct-favicon miss cache entries so recovered hosts re-fetch after TTL', async () => {
    let now = 1_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const pngDataUrl = 'data:image/png;base64,iVBORw0KGgo='
    ipcMocks.fetchFavicon.mockResolvedValueOnce(null).mockResolvedValueOnce(pngDataUrl)

    try {
      const firstRender = render(<StreamingText text="[Dash](http://localhost:5174/app)" />)
      await waitFor(() => {
        expect(ipcMocks.fetchFavicon).toHaveBeenCalledTimes(1)
      })
      firstRender.unmount()

      // Advance past the 10-minute negative cache TTL.
      now += 11 * 60_000

      const secondRender = render(<StreamingText text="[Dash](http://localhost:5174/app)" />)
      await waitFor(() => {
        const img = secondRender.container.querySelector(
          'img[data-direct-favicon="http://localhost:5174"]',
        )
        expect(img?.getAttribute('src')).toBe(pngDataUrl)
      })
      expect(ipcMocks.fetchFavicon).toHaveBeenCalledTimes(2)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('prefetches workspace files on pointer down and debounced hover for chat file links', () => {
    vi.useFakeTimers()
    try {
      const prefetchWorkspaceFile = vi.fn()
      const openWorkspaceFile = vi.fn()
      const { container } = render(
        <ChatDisplayPathProvider
          projectPath="/repo"
          worktreePath={null}
          workingPath="/repo"
          onOpenWorkspaceFile={openWorkspaceFile}
          onPrefetchWorkspaceFile={prefetchWorkspaceFile}
        >
          <StreamingText text="Check `scripts/pr/ready.ts:18` and [file](src/app.ts:4)." />
        </ChatDisplayPathProvider>,
      )

      const codeLink = container.querySelector('a.chat-file-code-link')
      const mdLink = screen.getByRole('link', { name: 'file' })
      expect(codeLink).not.toBeNull()

      // Brief hover that leaves before the debounce does not fire an unnecessary prefetch.
      if (codeLink) {
        fireEvent.pointerEnter(codeLink)
        vi.advanceTimersByTime(30)
        fireEvent.pointerLeave(codeLink)
        vi.advanceTimersByTime(100)
        expect(prefetchWorkspaceFile).not.toHaveBeenCalled()

        // Hover resting past the debounce warms the file.
        fireEvent.pointerEnter(codeLink)
        vi.advanceTimersByTime(60)
        expect(prefetchWorkspaceFile).toHaveBeenCalledWith('scripts/pr/ready.ts')
      }

      // Pointer down prefetches immediately without waiting for hover debounce.
      fireEvent.pointerDown(mdLink)
      expect(prefetchWorkspaceFile).toHaveBeenCalledWith('src/app.ts')
    } finally {
      vi.useRealTimers()
    }
  })
})
