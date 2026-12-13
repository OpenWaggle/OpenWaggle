import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ToolCallBlock } from '../ToolCallBlock'

vi.mock('@pierre/diffs/react', () => ({
  PatchDiff: () => null,
  useWorkerPool: () => undefined,
  WorkerPoolContextProvider: ({ children }: { readonly children: ReactNode }) => children,
}))

interface ServiceAtLimit {
  readonly service: string
  readonly name: string
  readonly free: boolean
}

/** A web_search result as Pi records it: the text the model reads and the fork's details. */
function searchResult(
  queryProviders: readonly { query: string; providers: string[]; limitReached?: string[] }[],
  more: {
    readonly serviceNames?: Readonly<Record<string, string>>
    readonly limitReached?: readonly ServiceAtLimit[]
  } = {},
) {
  return {
    content: {
      content: [{ type: 'text', text: 'Results' }],
      details: { queryProviders, ...more },
    },
    state: 'success',
  }
}

const EXA_AT_FREE_LIMIT = {
  serviceNames: { exa: 'Exa', brave: 'Brave Search' },
  limitReached: [{ service: 'exa', name: 'Exa', free: true }],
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

  it('warns that a service reached its limit when none was left to answer', () => {
    const { container } = render(
      <ToolCallBlock
        name="web_search"
        args='{"query":"electricity price spain"}'
        state="input-complete"
        result={searchResult(
          [{ query: 'electricity price spain', providers: [], limitReached: ['exa'] }],
          EXA_AT_FREE_LIMIT,
        )}
      />,
    )

    const row = screen.getByRole('button', { name: /^Exa reached its free limit/u })
    expect(row).toHaveTextContent('Exa reached its free limit')
    expect(row.querySelector('[data-tool-row-limit]')).toBeTruthy()
    expect(screen.queryByRole('img', { name: 'Failed' })).not.toBeInTheDocument()
    expect(container.querySelector('[data-tool-limit-notice]')).toBeNull()
  })

  it('names the service that answered, under a line for the one at its limit', () => {
    render(
      <ToolCallBlock
        name="web_search"
        args='{"query":"q"}'
        state="input-complete"
        result={searchResult(
          [{ query: 'q', providers: ['brave'], limitReached: ['exa'] }],
          EXA_AT_FREE_LIMIT,
        )}
      />,
    )

    expect(screen.getByText('Exa reached its free limit')).toBeInTheDocument()
    expect(screen.getByText('Searched the web with Brave Search · q')).toBeInTheDocument()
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
