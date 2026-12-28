import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

vi.mock('@/shared/lib/syntax/syntax-service', () => ({
  syntaxService: { highlight: syntaxMocks.highlight },
}))

describe('StreamingText conversation link and file icons', () => {
  beforeEach(() => {
    syntaxMocks.highlight.mockClear()
    resetFailedFaviconHostsForTests()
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
})
