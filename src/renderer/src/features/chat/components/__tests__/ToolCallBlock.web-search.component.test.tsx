import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ToolCallBlock } from '../ToolCallBlock'

vi.mock('@pierre/diffs/react', () => ({
  PatchDiff: () => null,
  useWorkerPool: () => undefined,
  WorkerPoolContextProvider: ({ children }: { readonly children: ReactNode }) => children,
}))

/** A web_search result as Pi records it: the text the model reads and the fork's details. */
function searchResult(queryProviders: readonly { query: string; providers: string[] }[]) {
  return {
    content: { content: [{ type: 'text', text: 'Results' }], details: { queryProviders } },
    state: 'success',
  }
}

describe('ToolCallBlock for web search', () => {
  it('names the service that answered the search', () => {
    const { container } = render(
      <ToolCallBlock
        name="web_search"
        args='{"query":"rust async runtimes"}'
        state="input-complete"
        result={searchResult([{ query: 'rust async runtimes', providers: ['exa'] }])}
      />,
    )

    expect(screen.getByText('Searched the web with Exa · rust async runtimes')).toBeInTheDocument()
    expect(container.querySelector('[data-tool-kind="web"]')).toBeTruthy()
  })

  it('names every service when several answered, and counts the queries', () => {
    render(
      <ToolCallBlock
        name="web_search"
        args='{"queries":["a","b"]}'
        state="input-complete"
        result={searchResult([
          { query: 'a', providers: ['openai'] },
          { query: 'b', providers: ['exa'] },
        ])}
      />,
    )

    expect(screen.getByText('Searched the web with OpenAI and Exa · 2 queries')).toBeInTheDocument()
  })

  it('shows a running search before any service has answered', () => {
    render(
      <ToolCallBlock name="web_search" args='{"query":"bun 1.4"}' state="running" isStreaming />,
    )

    expect(screen.getByText('Searching the web · bun 1.4...')).toBeInTheDocument()
  })

  it('shows the page a fetch reads', () => {
    render(
      <ToolCallBlock
        name="fetch_content"
        args='{"url":"https://bun.sh/blog"}'
        state="input-complete"
        result={{ content: 'page', state: 'success' }}
      />,
    )

    expect(screen.getByText('Read https://bun.sh/blog')).toBeInTheDocument()
  })
})
