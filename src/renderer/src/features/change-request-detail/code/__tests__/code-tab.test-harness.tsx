import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { vi } from 'vitest'
import { REQUEST_URL } from './code-tab-host'
import { render, type RenderResult } from '@testing-library/react'
import { createRendererQueryClient } from '@/queries/query-client'
import { ChangeRequestCodeTab, type ChangeRequestCodeTabProps } from '../ChangeRequestCodeTab'

/* The Code tab over the fake Host and diff view of `code-tab-host.tsx`. */

export function tabProps(overrides: Partial<ChangeRequestCodeTabProps> = {}) {
  const props: ChangeRequestCodeTabProps = {
    url: REQUEST_URL,
    headCommit: 'aaaaaaaaaa',
    provider: 'github',
    capabilities: { ...NO_CHANGE_REQUEST_CAPABILITIES, diff: true, viewedFilesOnHost: true },
    changedFiles: null,
    listHidden: false,
    onToggleList: vi.fn(),
    onOpenLink: vi.fn(),
    ...overrides,
  }
  return props
}

export interface RenderedTab extends RenderResult {
  readonly props: ChangeRequestCodeTabProps
  /** The tab's query cache, for a test that stands in for another window's change. */
  readonly client: QueryClient
  readonly rerenderTab: (next: Partial<ChangeRequestCodeTabProps>) => void
}

export function renderTab(overrides: Partial<ChangeRequestCodeTabProps> = {}) {
  const props = tabProps(overrides)
  const client = createRendererQueryClient()
  // One wrapper type across renders, so a rerender updates the tab rather than mounting it again.
  const ui = (next: Partial<ChangeRequestCodeTabProps>) => (
    <QueryClientProvider client={client}>
      <ChangeRequestCodeTab {...props} {...next} />
    </QueryClientProvider>
  )
  const result = render(ui({}))
  const rendered: RenderedTab = {
    ...result,
    props,
    client,
    rerenderTab: (next: Partial<ChangeRequestCodeTabProps>) => result.rerender(ui(next)),
  }
  return rendered
}
