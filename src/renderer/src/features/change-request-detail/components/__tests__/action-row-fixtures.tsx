import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSection, PAGE_DETAIL, REQUEST_URL, RUNNING_CHECKS } from './detail-fixtures'

/* The header's action row at its most crowded, for the fold tests and the ⋯ menu's items, and
 * the reads a detail test answers with. */

const KEY = `github:github.com/acme/tools#${String(PAGE_DETAIL.detail.number)}`

/** The most crowded row: a linked Session on the branch, and the longest merge label. */
export const CROWDED: ChangeRequestPageDetail = {
  ...PAGE_DETAIL,
  detail: {
    ...PAGE_DETAIL.detail,
    merge: { allowed: true, reason: null, methods: ['merge'] },
    mergeability: 'mergeable',
    reviewDecision: 'approved',
    // Still running, so Watch has something to wait for.
    checksState: 'pending',
  },
  capabilities: {
    ...NO_CHANGE_REQUEST_CAPABILITIES,
    actions: ['merge', 'draft', 'close'],
    mergeMethods: ['merge'],
  },
  projectPath: '/work/tools',
}

type SectionRequest = Parameters<typeof answerSection>[1]

/**
 * `readChangeRequest` answering `page` as the detail and `checks` as its head's checks, by
 * default one still running so Watch is on; every other section as `answerSection` does.
 */
export function answerPage(page: ChangeRequestPageDetail, checks = RUNNING_CHECKS) {
  return (target: unknown, request: SectionRequest) => {
    if (request === 'detail') {
      return Promise.resolve({ section: 'detail', outcome: { ok: true, value: page } })
    }
    if (request === 'checks') {
      return Promise.resolve({ section: 'checks', outcome: { ok: true, value: checks } })
    }
    return answerSection(target, request)
  }
}

/** The request's linked Session, on its branch. */
export function linkedSession(watching: boolean) {
  return {
    requests: [
      {
        key: KEY,
        sessions: [
          {
            sessionId: 'session-3',
            title: 'Fix the glab timeout',
            projectPath: '/work/tools',
            watching,
            archived: false,
            onRequestBranch: true,
          },
        ],
      },
    ],
  }
}

export async function renderCrowded() {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
    '/pages/pull-requests',
  )
  await screen.findByRole('button', { name: 'Open Session' })
}
