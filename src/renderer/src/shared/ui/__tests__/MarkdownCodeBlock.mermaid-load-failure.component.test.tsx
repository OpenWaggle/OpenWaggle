import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MarkdownCodeBlock } from '../MarkdownCodeBlock'

vi.mock('@/shared/lib/syntax/syntax-service', () => ({
  syntaxService: {
    highlight: vi.fn(async (input: { source: string; language: string; theme: string }) => ({
      status: 'plain-text' as const,
      language: input.language,
      theme: input.theme,
      lines: input.source.split('\n').map((line) => [{ content: line }]),
      elapsedMs: 0,
    })),
  },
}))

// The diagram chunk fails to load, as after an app update replaced the renderer's files.
vi.mock('../MermaidDiagram', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

describe('MarkdownCodeBlock Mermaid chunk load failure', () => {
  it('leaves the block as its source instead of breaking the transcript', async () => {
    await act(async () => {
      render(
        <MarkdownCodeBlock language="mermaid">{'flowchart TD\n  A --> B\n'}</MarkdownCodeBlock>,
      )
    })

    expect(screen.getByRole('region', { name: 'mermaid source' })).toHaveTextContent('A --> B')
    expect(screen.queryByRole('img')).toBeNull()
  })
})
