import { SessionId } from '@shared/types/brand'
import type { SessionLineageSummary } from '@shared/types/session'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useHivePanelViewStore } from '../../state/hive-panel-view-store'

const listHiveTreeSessionCatalogPage = vi.hoisted(() => vi.fn())
const sendMessage = vi.hoisted(() => vi.fn())
const getSessionDetail = vi.hoisted(() => vi.fn())
const navigate = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({
  api: { listHiveTreeSessionCatalogPage, sendMessage, getSessionDetail },
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => navigate,
}))

import { HivePanel } from '../HivePanel'

import { hivePage, summary, workerLineage } from './hive-panel.test-utils'

const WORKER = SessionId('helper')
const ASKED: Partial<SessionLineageSummary> = {
  delegationState: 'needs_attention',
  attentionCause: 'worker_request',
  attentionReason: 'Reuse the retry helper or add one?',
  parentWillAct: false,
}

function stuckWorker(lineage: Partial<SessionLineageSummary>) {
  return summary(String(WORKER), {
    title: 'Retry helper',
    lineage: { ...workerLineage, ...lineage },
  })
}

async function renderHive(lineage: Partial<SessionLineageSummary>) {
  listHiveTreeSessionCatalogPage.mockResolvedValue(hivePage([stuckWorker(lineage)]))
  renderWithQueryClient(<HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />)
  await screen.findByRole('treeitem', { name: /Session: queen\b/u })
}

function userMessage(text: string, metadata?: { readonly hiveWake: true }) {
  return {
    id: `m-${text}`,
    role: 'user',
    parts: [{ type: 'text', text }],
    createdAt: 1,
    ...(metadata ? { metadata } : {}),
  }
}

const showToast = vi.fn()

describe('a stuck Worker in the Hive panel (ADR 0059)', () => {
  beforeEach(() => {
    listHiveTreeSessionCatalogPage.mockReset()
    sendMessage.mockReset().mockResolvedValue({ outcome: 'delivered' })
    getSessionDetail.mockReset()
    navigate.mockReset().mockResolvedValue(undefined)
    showToast.mockReset()
    useUIStore.setState({ showToast })
    registerSidebarSessionActions(null)
    useHivePanelViewStore.setState({ view: 'tree', showArchived: false, collapsed: {} })
  })

  it('shows what it asked under its row and sends the person’s answer from there', async () => {
    await renderHive(ASKED)

    const card = within(screen.getByRole('treeitem', { name: /Session: Retry helper\b/u }))
    expect(
      card.getByText(
        "Asked queen for help: Reuse the retry helper or add one? queen isn't running, so no agent will pick this up.",
      ),
    ).toBeInTheDocument()
    const answer = card.getByRole('textbox', { name: 'Answer Retry helper' })
    expect(card.getByRole('button', { name: 'Send answer' })).toBeDisabled()

    fireEvent.click(answer)
    fireEvent.change(answer, { target: { value: '  Reuse it.  ' } })
    fireEvent.keyDown(answer, { key: 'Enter' })

    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(WORKER, { text: 'Reuse it.', attachments: [] }, ''),
    )
    await waitFor(() => expect(answer).toHaveValue(''))
    // Working in the card never opens the Worker, as a click on its row would.
    expect(navigate).not.toHaveBeenCalled()
  })

  it('keeps the answer and says why when the Session Host refuses it', async () => {
    sendMessage.mockResolvedValue({ outcome: 'refused', message: 'The Worker was archived.' })
    await renderHive(ASKED)

    const answer = screen.getByRole('textbox', { name: 'Answer Retry helper' })
    fireEvent.change(answer, { target: { value: 'Reuse it.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        "Couldn't send to Retry helper: The Worker was archived.",
        'error',
      ),
    )
    expect(answer).toHaveValue('Reuse it.')
  })

  it('retries a failed Run by sending the Worker’s last message again', async () => {
    getSessionDetail.mockResolvedValue({
      id: WORKER,
      messages: [userMessage('Write the retry helper.'), userMessage('Also add tests.')],
      executionModel: 'anthropic/claude',
    })
    await renderHive({ delegationState: 'needs_attention', attentionCause: 'run_failed' })

    expect(screen.getByText("Its last run failed. queen isn't running.")).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Answer Retry helper' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(
        WORKER,
        { text: 'Also add tests.', attachments: [] },
        'anthropic/claude',
      ),
    )
  })

  it('never sends a Hive wake notice again', async () => {
    getSessionDetail.mockResolvedValue({
      id: WORKER,
      messages: [userMessage('Worker updates arrived.', { hiveWake: true })],
    })
    await renderHive({ delegationState: 'needs_attention', attentionCause: 'run_lost' })

    expect(
      screen.getByText("Its last run was cut off when the app closed. queen isn't running."),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        "Couldn't send to Retry helper: It has no message to send again. Open it to continue.",
        'error',
      ),
    )
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('opens the parent with the Hive panel kept open', async () => {
    await renderHive(ASKED)

    fireEvent.click(screen.getByRole('button', { name: 'Open queen' }))

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/sessions/$sessionId', params: { sessionId: 'queen' } }),
    )
  })

  it('shows the card under the row in the By next actor view too', async () => {
    useHivePanelViewStore.setState({ view: 'by-next-actor' })
    listHiveTreeSessionCatalogPage.mockResolvedValue(hivePage([stuckWorker(ASKED)]))
    renderWithQueryClient(<HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />)

    const needsYou = await screen.findByRole('group', { name: 'Needs you Hive sessions' })
    expect(within(needsYou).getByRole('textbox', { name: 'Answer Retry helper' })).toBeVisible()
  })

  it('shows nothing while the parent will pick the Worker up', async () => {
    await renderHive({ ...ASKED, parentWillAct: true })

    expect(screen.getByRole('treeitem', { name: /Session: Retry helper\b/u })).toHaveTextContent(
      'Asked queen for help',
    )
    expect(screen.queryByRole('textbox', { name: 'Answer Retry helper' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})
