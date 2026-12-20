import type { ActionCatalog, ProjectTaskDiscovery } from '@shared/types/action-definitions'
import type {
  ActionManagementRequest,
  ActionManagementResult,
} from '@shared/types/action-management'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { taskReferenceKey } from '../../../lib/action-panel-scripts'
import { useActionPanelStore } from '../../../state/action-panel-store'
import {
  scriptCommandMemoryKey,
  useScriptCommandMemory,
} from '../../../state/script-command-memory-store'
import { actionCatalog, TEST_ACTION, TEST_TASK } from '../../__tests__/native-action-fixtures'

const mocks = vi.hoisted(() => ({
  manage: vi.fn<(request: ActionManagementRequest) => Promise<ActionManagementResult>>(),
  navigate: vi.fn(),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('@/features/chat/hooks', () => ({
  useChat: () => ({ activeSession: { id: 'session', projectPath: '/repo' } }),
}))
vi.mock('@/shared/lib/ipc', () => ({ api: { manageProjectActions: mocks.manage } }))

import { ActionPanel } from '../ActionPanel'

const scope = { projectPath: '/repo' }
let discovery: ProjectTaskDiscovery = { tasks: [TEST_TASK], diagnostics: [] }
function serve(catalog: ActionCatalog) {
  mocks.manage.mockImplementation(async ({ operation }) => {
    if (operation.type === 'catalog' || operation.type === 'edit') {
      return { type: 'catalog', catalog }
    }
    if (operation.type === 'discover') return { type: 'discovery', discovery }
    throw new Error(`Unexpected operation ${operation.type}`)
  })
}
function edits() {
  return mocks.manage.mock.calls.flatMap(([request]) =>
    request.operation.type === 'edit' ? [request.operation.edit] : [],
  )
}
function PanelHost() {
  const request = useActionPanelStore((state) => state.request)
  return request ? <ActionPanel request={request} /> : null
}
async function openEditor(actionId: string | null) {
  useActionPanelStore.getState().openPanel({ kind: 'action', scope, actionId, origin: 'settings' })
  renderWithQueryClient(<PanelHost />)
  const panel = within(await screen.findByTestId('action-panel'))
  await panel.findByLabelText('Name')
  return panel
}
const linkedTest = {
  ...TEST_ACTION,
  invocation: { type: 'task' as const, task: TEST_TASK.reference },
}

describe('guided action editor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Linux')
    discovery = { tasks: [TEST_TASK], diagnostics: [] }
    useActionPanelStore.setState({ request: null, drafts: {}, recentlySaved: null })
    useScriptCommandMemory.setState({ commands: {} })
    useChatStore.setState({
      activeSession: fromPartial({ id: 'session', projectPath: '/repo' }),
      activeSessionId: fromPartial('session'),
    })
    serve(actionCatalog())
  })

  it('pins a one-line summary that expands into the full sentence', async () => {
    const panel = await openEditor(null)
    fireEvent.click(await panel.findByRole('button', { name: /test.*vitest run/i }))
    const summary = panel.getByRole('button', { name: /^Runs pnpm run test/ })
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(summary).toHaveTextContent('Runs pnpm run test · stops when done · only you')
    fireEvent.click(summary)
    expect(summary).toHaveTextContent(
      'Clicking “Run tests (website)” in Project Actions runs pnpm run test',
    )
  })

  it('points to the Project Actions panel, not the retired + Action menu', async () => {
    const panel = await openEditor(null)
    await panel.findByRole('radio', { name: /A script from this project/ })
    expect(
      panel.getByText(/Save a command once, then run it with one click from/),
    ).toHaveTextContent('Project Actions')
    expect(panel.getByText('This is the name you’ll click in Project Actions.')).toBeInTheDocument()
    expect(panel.getByText('Icon in Project Actions')).toBeInTheDocument()
    expect(screen.getByTestId('action-panel')).not.toHaveTextContent('+ Action')
  })

  it('moves a choice with the arrow keys, keeping one tab stop per question', async () => {
    const panel = await openEditor(null)
    const script = await panel.findByRole('radio', { name: /A script from this project/ })
    const command = panel.getByRole('radio', { name: /A command I type myself/ })
    expect(script).toHaveAttribute('tabindex', '0')
    expect(command).toHaveAttribute('tabindex', '-1')
    fireEvent.keyDown(script, { key: 'ArrowDown' })
    expect(command).toBeChecked()
    expect(command).toHaveFocus()
    expect(panel.getByLabelText('Command')).toBeInTheDocument()
  })

  it('closes on Escape from inside the panel and keeps the draft', async () => {
    const panel = await openEditor(null)
    const name = panel.getByLabelText('Name')
    fireEvent.change(name, { target: { value: 'Half done' } })
    act(() => name.focus())
    fireEvent.keyDown(name, { key: 'Escape' })
    await waitFor(() => expect(useActionPanelStore.getState().request).toBeNull())
    expect(useActionPanelStore.getState().drafts['/repo']).toBeDefined()
  })

  it('explains a linked script that is missing here and offers the last command it ran', async () => {
    discovery = { tasks: [], diagnostics: [] }
    serve({ ...actionCatalog(), actions: [{ source: 'local', definition: linkedTest }] })
    useScriptCommandMemory.setState({
      commands: {
        [scriptCommandMemoryKey('/repo', taskReferenceKey(TEST_TASK.reference))]: 'pnpm run test',
      },
    })
    const panel = await openEditor(TEST_ACTION.id)
    expect(await panel.findByText(/script isn’t in this workspace’s/)).toBeInTheDocument()
    expect(panel.getByRole('button', { name: 'Keep it linked' })).toBeEnabled()
    expect(panel.queryByRole('button', { name: 'Pick another script' })).toBeNull()
    fireEvent.click(panel.getByRole('button', { name: 'Use the last known command instead' }))
    expect(panel.getByLabelText('Command')).toHaveValue('pnpm run test')
  })

  it('says why a script in a folder that is not a workspace cannot run', async () => {
    discovery = {
      tasks: [],
      // Diagnostics alone would leave a missing script undecided; the refusal still explains it.
      diagnostics: [{ source: 'package.json', message: 'Could not read manifest' }],
      refused: [
        {
          reference: TEST_TASK.reference,
          refusal: { type: 'not-a-workspace', directory: 'website', declaredIn: 'package.json' },
        },
      ],
    }
    serve({ ...actionCatalog(), actions: [{ source: 'local', definition: linkedTest }] })
    const panel = await openEditor(TEST_ACTION.id)
    expect(await panel.findByRole('status')).toHaveTextContent(
      'The test script in website/package.json can’t run yet. website is not a workspace of this project. Add it to "workspaces" in package.json to run its scripts. Nothing changes unless you choose.',
    )
    expect(panel.queryByText(/script isn’t in this workspace’s/)).toBeNull()
    expect(panel.getByRole('button', { name: 'Keep it linked' })).toBeEnabled()
  })

  it('says when it has never seen the missing script’s command', async () => {
    discovery = { tasks: [], diagnostics: [] }
    serve({ ...actionCatalog(), actions: [{ source: 'local', definition: linkedTest }] })
    const panel = await openEditor(TEST_ACTION.id)
    expect(await panel.findByText(/hasn’t seen the command this script ran/)).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: 'Use the last known command instead' })).toBeNull()
  })

  it('removes a shared action only after spelling out what removal means', async () => {
    serve({ ...actionCatalog(), actions: [{ source: 'project', definition: TEST_ACTION }] })
    const panel = await openEditor(TEST_ACTION.id)
    fireEvent.click(panel.getByRole('button', { name: 'Remove this action' }))
    expect(panel.getByRole('alert')).toHaveTextContent(
      'Everyone on the project loses this action once you commit.',
    )
    expect(panel.getByRole('button', { name: 'Keep it' })).toHaveFocus()
    fireEvent.click(panel.getByRole('button', { name: 'Remove' }))
    await waitFor(() =>
      expect(edits()).toEqual([{ type: 'delete-action', id: TEST_ACTION.id, storage: 'project' }]),
    )
  })

  it('restores the shared version of a locally overridden action', async () => {
    serve({ ...actionCatalog(), actions: [{ source: 'override', definition: TEST_ACTION }] })
    const panel = await openEditor(TEST_ACTION.id)
    expect(panel.getByRole('button', { name: /Who should get these changes/ })).toBeInTheDocument()
    fireEvent.click(panel.getByRole('button', { name: 'Restore shared version' }))
    expect(panel.getByRole('alert')).toHaveTextContent('you’ll use the shared “Test” again')
    fireEvent.click(panel.getByRole('button', { name: 'Restore shared version' }))
    await waitFor(() =>
      expect(edits()).toEqual([{ type: 'delete-action', id: TEST_ACTION.id, storage: 'local' }]),
    )
  })

  it('focuses the script list from Pick another script when other scripts exist', async () => {
    const other = { ...TEST_TASK, reference: { ...TEST_TASK.reference, task: 'lint' } }
    discovery = { tasks: [other], diagnostics: [] }
    serve({ ...actionCatalog(), actions: [{ source: 'local', definition: linkedTest }] })
    const panel = await openEditor(TEST_ACTION.id)
    fireEvent.click(await panel.findByRole('button', { name: 'Pick another script' }))
    expect(panel.getByRole('button', { name: /lint/ })).toHaveFocus()
    fireEvent.click(panel.getByRole('button', { name: 'Keep it linked' }))
    expect(panel.queryByText(/script isn’t in this workspace’s/)).toBeNull()
  })

  it('keeps edits as a new action when the saved one disappears meanwhile', async () => {
    const panel = await openEditor(TEST_ACTION.id)
    fireEvent.change(panel.getByLabelText('Name'), { target: { value: 'Tests, mine' } })
    serve({ ...actionCatalog(), revision: 'catalog-2', actions: [] })
    fireEvent.click(panel.getByRole('button', { name: 'Save changes' }))
    fireEvent.click(await panel.findByRole('button', { name: 'Save mine as a new action' }))
    await waitFor(() =>
      expect(useActionPanelStore.getState().request).toMatchObject({ actionId: null }),
    )
    const renewed = within(await screen.findByTestId('action-panel'))
    expect(await renewed.findByLabelText('Name')).toHaveValue('Tests, mine')
    expect(renewed.queryByText('You have something unfinished')).toBeNull()
  })

  it('names the project it saves to when the current session is elsewhere', async () => {
    useChatStore.setState({ activeSession: fromPartial({ id: 'other', projectPath: '/other' }) })
    const panel = await openEditor(null)
    expect(
      panel.getByText('This is for repo, not the project of your current session (other).'),
    ).toBeInTheDocument()
  })

  it('refuses Run now after switching to another session', async () => {
    useActionPanelStore.getState().openPanel({
      kind: 'action',
      scope: { projectPath: '/repo', sessionId: 'session' },
      actionId: null,
      origin: 'session',
    })
    renderWithQueryClient(<PanelHost />)
    const panel = within(await screen.findByTestId('action-panel'))
    fireEvent.click(await panel.findByRole('button', { name: /test.*vitest run/i }))
    fireEvent.click(panel.getByRole('button', { name: 'Save action' }))
    await waitFor(() => expect(useUIStore.getState().toastData?.action?.label).toBe('Run now'))
    useChatStore.setState({ activeSessionId: fromPartial('elsewhere') })
    useUIStore.getState().toastData?.action?.onClick?.()
    expect(useUIStore.getState().toastData?.message).toBe(
      'Open the session you saved it from, or run it from Project Actions.',
    )
    expect(mocks.manage.mock.calls.some(([request]) => request.operation.type === 'start')).toBe(
      false,
    )
  })
})
