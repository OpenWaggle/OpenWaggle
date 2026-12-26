import { WorkingPath } from '@shared/types/brand'
import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestMarkdown } from '../ChangeRequestMarkdown'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import type { MarkdownImages } from '../inspector-markdown'
import {
  answerReads,
  inspectorApi,
  pageDetail,
  REQUEST_URL,
  resetInspectorApi,
  sectionsRead,
} from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

function renderMarkdown(text: string, images: MarkdownImages | null) {
  return <ChangeRequestMarkdown images={images}>{text}</ChangeRequestMarkdown>
}

function showInspector() {
  return renderWithQueryClient(
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={REQUEST_URL}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={renderMarkdown}
    />,
  )
}

async function description() {
  const section = (await screen.findByRole('heading', { name: 'Description' })).closest('section')
  if (!(section instanceof HTMLElement)) throw new Error('No Description section.')
  return within(section)
}

describe('the inspector Overview’s description', () => {
  beforeEach(() => {
    resetInspectorApi()
  })

  it('shows the description’s Markdown last, reading its images as the description’s', async () => {
    answerReads({
      detail: pageDetail(
        { images: true },
        'Bounds **every** call.\n\n![flow](https://x.test/flow.png)',
      ),
      image: {
        ok: true,
        value: { status: 'refused', reason: 'not-in-item', message: 'Not in the description.' },
      },
    })
    showInspector()
    const section = await description()

    expect(await section.findByText('every')).toHaveProperty('tagName', 'STRONG')
    expect(await section.findByText('[Image: flow]')).toBeInTheDocument()
    expect(inspectorApi.readChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { section: 'image', source: 'https://x.test/flow.png' },
    )
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(headings.at(-1)).toBe('Description')
  })

  it('names an image and reads none where the host’s images cannot be read', async () => {
    answerReads({ detail: pageDetail({}, '![flow](https://x.test/flow.png)') })
    showInspector()

    expect(await (await description()).findByText('[Image: flow]')).toBeInTheDocument()
    expect(sectionsRead()).not.toContain('image')
  })

  it('says when there is no description, and shows nothing where the host cannot read it', async () => {
    answerReads({ detail: pageDetail({}, '  ') })
    const { unmount } = showInspector()
    expect(await (await description()).findByText('No description.')).toBeInTheDocument()
    unmount()

    resetInspectorApi()
    showInspector()
    expect(await screen.findByRole('heading', { name: /Changed files/u })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Description' })).toBeNull())
  })
})
