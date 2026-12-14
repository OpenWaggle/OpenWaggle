import { SessionId } from '@shared/types/brand'
import type { SessionLineageSummary, SessionSummary } from '@shared/types/session'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { queryKeys } from '@/queries/query-keys'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const listHiveSessionCatalogPage = vi.hoisted(() => vi.fn())
const navigate = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({ api: { listHiveSessionCatalogPage } }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => navigate,
}))

import { StuckWorkerCard } from '../StuckWorkerCard'

const WORKER = SessionId('worker')
const QUEEN = SessionId('queen')

const WORKER_LINEAGE: SessionLineageSummary = {
  role: 'worker',
  parentSessionId: QUEEN,
  hiveRootSessionId: QUEEN,
  parentTitle: 'Release Queen',
  directWorkerCount: 0,
  activeDirectWorkerCount: 0,
  delegationState: 'working',
}

function session(id: SessionId, lineage: SessionLineageSummary) {
  const summary: SessionSummary = {
    id,
    title: String(id),
    projectPath: '/project',
    createdAt: 1,
    updatedAt: 1,
    lineage,
  }
  return summary
}

const queen = session(QUEEN, { role: 'queen', directWorkerCount: 1, activeDirectWorkerCount: 1 })

/** The Worker's Hive page as the Host reads it, its Delegation in `lineage`. */
function hostReads(lineage: Partial<SessionLineageSummary>) {
  listHiveSessionCatalogPage.mockResolvedValue({
    context: [session(WORKER, { ...WORKER_LINEAGE, ...lineage }), queen],
    workers: [],
  })
}

const STUCK = { delegationState: 'needs_attention', parentWillAct: false } as const

function renderCard(onRetry?: () => Promise<void>) {
  return renderWithQueryClient(
    <>
      <StuckWorkerCard onRetry={onRetry} sessionId={WORKER} />
      <form data-chat-composer-form="">
        <textarea aria-label="Message input" />
      </form>
    </>,
  )
}

function card() {
  return screen.findByRole('region', { name: 'Stuck — no agent will pick it up' })
}

describe('the stuck card above a Worker’s composer (ADR 0059)', () => {
  beforeEach(() => {
    navigate.mockReset().mockResolvedValue(undefined)
    listHiveSessionCatalogPage.mockReset()
    useSessionStatusStore.setState(useSessionStatusStore.getInitialState())
    // The renderer knows the open Session is a Worker from its catalog summary.
    useSessionStore.setState({ sessions: [session(WORKER, WORKER_LINEAGE)] })
  })

  it('says a Worker asked its idle parent for help, and the person can answer it', async () => {
    hostReads({
      ...STUCK,
      attentionCause: 'worker_request',
      attentionReason: 'Reuse the retry helper or add one?',
    })
    renderCard()

    expect(await card()).toHaveTextContent(
      "Asked Release Queen for help: Reuse the retry helper or add one? Release Queen isn't running, so no agent will pick this up.",
    )
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Answer it yourself' }))
    expect(screen.getByRole('textbox', { name: 'Message input' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Open Release Queen' }))
    expect(navigate).toHaveBeenCalledWith({
      to: '/sessions/$sessionId',
      params: { sessionId: String(QUEEN) },
    })
  })

  it.each([
    ['run_failed', "Its last run failed. Release Queen isn't running."],
    ['run_lost', "Its last run was cut off when the app closed. Release Queen isn't running."],
  ] as const)('offers Retry for a %s Worker', async (attentionCause, text) => {
    hostReads({ ...STUCK, attentionCause })
    const onRetry = vi.fn(() => Promise.resolve())
    renderCard(onRetry)

    expect(await card()).toHaveTextContent(text)
    expect(screen.queryByRole('button', { name: 'Answer it yourself' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Release Queen' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('ends a help request without the Worker’s reason at the request', async () => {
    hostReads({ ...STUCK, attentionCause: 'worker_request' })
    renderCard()

    expect(await card()).toHaveTextContent(
      "Asked Release Queen for help. Release Queen isn't running, so no agent will pick this up.",
    )
  })

  it.each([
    ['its parent will act on it', { ...STUCK, parentWillAct: true }],
    ['it is working', { delegationState: 'working' }],
  ] as const)('shows nothing while %s', async (_case, lineage) => {
    hostReads(lineage)
    renderCard()

    await waitFor(() => expect(listHiveSessionCatalogPage).toHaveBeenCalled())
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('shows nothing while its Run waits on the person’s answer, which is its own card', async () => {
    hostReads({ ...STUCK, attentionCause: 'worker_request' })
    useSessionStatusStore.getState().setStatus(WORKER, 'awaiting-input', 1)
    renderCard()

    await waitFor(() => expect(listHiveSessionCatalogPage).toHaveBeenCalled())
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('goes as soon as the Host reads the Worker as no longer stuck', async () => {
    hostReads({ ...STUCK, attentionCause: 'run_failed' })
    const { client } = renderCard(() => Promise.resolve())
    await card()

    // A new Run cleared the state; the Hive subscription reads the Hive again.
    hostReads({ delegationState: 'working' })
    await act(() => client.invalidateQueries({ queryKey: queryKeys.sessionHives }))

    await waitFor(() => expect(screen.queryByRole('region')).not.toBeInTheDocument())
  })

  it('reads no Hive for a Session that is not a Worker', async () => {
    useSessionStore.setState({ sessions: [queen] })
    renderWithQueryClient(<StuckWorkerCard onRetry={undefined} sessionId={QUEEN} />)

    await act(() => Promise.resolve())
    expect(listHiveSessionCatalogPage).not.toHaveBeenCalled()
  })
})
