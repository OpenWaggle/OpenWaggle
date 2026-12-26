import { act, screen, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestMarkdown } from '../ChangeRequestMarkdown'
import { subjectImages } from '../ChangeRequestMarkdownImage'
import type { MarkdownSubject } from '../inspector-markdown'
import {
  answerReads,
  inspectorApi,
  REQUEST_URL,
  resetInspectorApi,
  sectionsRead,
} from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const SUBJECT: MarkdownSubject = {
  url: REQUEST_URL,
  subjectId: 'c1',
  page: 'https://github.com/o/r/pull/7#c1',
  site: 'GitHub',
}
const PIXEL = 'data:image/png;base64,iVBORw0KGgo='

const TABLE = ['| Role | For |', '| --- | --- |', '| `--color-bg` | Cards |'].join('\n')

let comeIntoView: () => void = () => undefined

describe('a comment’s Markdown', () => {
  beforeEach(() => {
    resetInspectorApi()
    comeIntoView = () => undefined
    class TestIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        comeIntoView = () =>
          callback(
            [fromPartial<IntersectionObserverEntry>({ isIntersecting: true })],
            fromPartial<IntersectionObserver>({}),
          )
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', TestIntersectionObserver)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads an image through the Host only once it comes into view', async () => {
    answerReads({
      image: {
        ok: true,
        value: { status: 'image', dataUrl: PIXEL, mimeType: 'image/png', bytes: 8 },
      },
    })
    renderWithQueryClient(
      <ChangeRequestMarkdown images={subjectImages(SUBJECT, true)}>
        {'![diagram](https://x.test/a.png)'}
      </ChangeRequestMarkdown>,
    )

    expect(screen.getByRole('img', { name: 'Reading the image diagram' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    expect(sectionsRead()).toEqual([])

    act(() => comeIntoView())
    const image = await screen.findByRole('img', { name: 'diagram' })
    expect(image).toHaveAttribute('src', PIXEL)
    expect(inspectorApi.readChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { section: 'image', source: 'https://x.test/a.png', subjectId: 'c1' },
    )
  })

  it('shows the alt text with a link to the provider’s page when the Host refuses an image', async () => {
    answerReads({
      image: {
        ok: true,
        value: { status: 'refused', reason: 'host-not-allowed', message: 'Not from GitHub.' },
      },
    })
    renderWithQueryClient(
      <ChangeRequestMarkdown images={subjectImages(SUBJECT, true)}>
        {'![diagram](https://evil.test/a.png)'}
      </ChangeRequestMarkdown>,
    )
    act(() => comeIntoView())

    expect(await screen.findByText('[Image: diagram]')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'See it on GitHub' })).toHaveAttribute(
      'href',
      SUBJECT.page,
    )
    expect(document.querySelector('img')).toBeNull()
  })

  it('names an image and reads nothing without a subject', async () => {
    renderWithQueryClient(
      <ChangeRequestMarkdown>{'![diagram](https://x.test/a.png)'}</ChangeRequestMarkdown>,
    )
    act(() => comeIntoView())

    expect(screen.getByText('[Image: diagram]')).toBeInTheDocument()
    await waitFor(() => expect(sectionsRead()).toEqual([]))
  })

  it('draws GitHub’s alert quotes as callouts, without the marker, and leaves other quotes', () => {
    renderWithQueryClient(
      <ChangeRequestMarkdown>
        {
          '> [!WARNING]\n> Back up the stash first.\n\n> [!tip]\n> Lower case works.\n\n> [!NOTE] Not alone on its line'
        }
      </ChangeRequestMarkdown>,
    )

    const warning = screen.getByRole('note', { name: 'Warning' })
    expect(warning).toHaveTextContent(/^Warning\s*Back up the stash first\.$/u)
    expect(warning).not.toHaveTextContent('[!WARNING]')
    expect(warning.className).toContain('border-warning')
    expect(screen.getByRole('note', { name: 'Tip' })).toHaveTextContent(
      /^Tip\s*Lower case works\.$/u,
    )
    // GitHub reads a marker only alone on its line; anything else stays a quote.
    expect(screen.getByText(/Not alone on its line/u).closest('blockquote')).not.toBeNull()
    expect(screen.getAllByRole('note')).toHaveLength(2)
  })

  // jsdom draws no CSS: this pins the classes the layout reads (ChangeRequestMarkdown.tsx).
  it('wraps a table in a wide box and keeps its code whole in a narrow one, scrolling in its box', () => {
    renderWithQueryClient(<ChangeRequestMarkdown>{TABLE}</ChangeRequestMarkdown>)

    const table = screen.getByRole('table')
    expect(table.parentElement).toHaveClass('markdown-table-scroll')
    const prose = table.closest('.prose')
    // The table's own box is the size container the narrow rules read, not the prose wrapper.
    expect(prose).toHaveClass('[&_.markdown-table-scroll]:@container')
    expect(prose).not.toHaveClass('@container')
    expect(prose).toHaveClass('[&_td]:min-w-24', '[&_td]:[overflow-wrap:normal]')
    expect(prose).toHaveClass('@max-md:[&_table]:w-max', '@max-md:[&_td_code]:whitespace-nowrap')
    // A wide box keeps the table as wide as its comment, wrapping its code after hyphens.
    expect(prose).not.toHaveClass('[&_table]:w-max')
    expect(prose).not.toHaveClass('[&_td_code]:whitespace-nowrap')
  })

  // A comment's author never puts a script, a handler, a script link or an image the Host did not
  // read on the page. Checked against `urlTransform={safeMarkdownUrlTransform}` (ChangeRequestMarkdown
  // .tsx: the data and relative images) and `return images({ source: src, alt: alt ?? '' })`
  // (markdown-image.tsx). Raw HTML is never parsed (no rehype-raw), so it shows as text; parsed, the
  // sanitizer (`[rehypeSanitize, safeMarkdownSanitizeSchema]`) is what keeps it out. A script link
  // has three guards (the sanitizer's protocols, the URL transform, `SafeMarkdownLink`): it fails only
  // with all three removed.
  it('draws no script, handler, script link or image the Host did not read', async () => {
    answerReads({
      image: {
        ok: true,
        value: { status: 'image', dataUrl: PIXEL, mimeType: 'image/png', bytes: 8 },
      },
    })
    const { container } = renderWithQueryClient(
      <ChangeRequestMarkdown images={subjectImages(SUBJECT, true)}>
        {[
          '<script>window.ran = true</script>',
          '<img src="https://x.test/raw.png" onerror="window.ran = true">',
          '<a href="javascript:window.ran = true">raw link</a>',
          '[markdown link](javascript:window.ran=true)',
          '![inline](data:image/png;base64,iVBORw0KGgo=)',
          '![relative](./a.png)',
          '![remote](https://x.test/a.png)',
        ].join('\n\n')}
      </ChangeRequestMarkdown>,
    )
    act(() => comeIntoView())
    await screen.findByRole('img', { name: 'remote' })

    const elements = [...container.querySelectorAll('*')]
    expect(container.querySelector('script')).toBeNull()
    expect(elements.flatMap((element) => element.getAttributeNames())).not.toContainEqual(
      expect.stringMatching(/^on/u),
    )
    const hrefs = [...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))
    expect(hrefs.filter((href) => href !== null && !href.startsWith('https://'))).toEqual([])
    expect(screen.getByText('markdown link').closest('a')).toBeNull()
    // The one image drawn is the Host's answer; the others are named, never fetched.
    expect(screen.getByText('[Image: inline]')).toBeInTheDocument()
    expect(screen.getByText('[Image: relative]')).toBeInTheDocument()
    expect(
      [...container.querySelectorAll('img')].map((image) => image.getAttribute('src')),
    ).toEqual([PIXEL])
    expect(sectionsRead()).toEqual(['image'])
  })
})
