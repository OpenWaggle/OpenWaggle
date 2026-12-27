import { WorkingPath } from '@shared/types/brand'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import { answerReads, pageDetail, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

/* A request from a fork names its head with the fork's owner, as GitHub writes it. */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

function answerDetail(fork: Pick<ChangeRequestDetail, 'crossRepository' | 'headOwner'>) {
  const read = pageDetail({})
  if (!read.ok) throw new Error('the fixture reads')
  answerReads({
    detail: { ok: true, value: { ...read.value, detail: { ...read.value.detail, ...fork } } },
  })
}

async function showPanel() {
  renderWithQueryClient(
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={REQUEST_URL}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />,
  )
  await screen.findByRole('heading', { name: 'Ship lifecycle panel' })
}

beforeEach(() => {
  resetInspectorApi()
})

describe('the inspector’s branch line', () => {
  // Checked against `headBranchLabel(outcome.value.detail)` in ChangeRequestPanelContent.tsx: a
  // fork's request showed only "feature/panel", as if the branch were in the base repository.
  it('names a fork’s branch with its owner', async () => {
    answerDetail({ crossRepository: true, headOwner: 'octo-dev' })
    await showPanel()

    expect(await screen.findByText('octo-dev:feature/panel → main')).toBeInTheDocument()
  })

  it('names the branch alone when the head is in the same repository', async () => {
    answerDetail({ crossRepository: false, headOwner: 'octo-dev' })
    await showPanel()

    expect(await screen.findByText('feature/panel → main')).toBeInTheDocument()
  })
})
