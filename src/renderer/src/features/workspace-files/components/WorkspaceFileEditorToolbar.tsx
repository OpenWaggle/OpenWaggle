import type { WorkspaceTextFileReadResult } from '@shared/types/workspace-files'
import { Save } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/Button'
import type { SaveStatus } from '../hooks/useWorkspaceFileEditing'
import { useWorkspaceToolbarFit } from '../hooks/useWorkspaceToolbarFit'
import type { ToolbarFit } from '../lib/workspace-toolbar-fit'
import { EncodingMenu, EncodingTrigger } from './WorkspaceEncodingMenu'
import { WorkspaceLanguageMenu } from './WorkspaceLanguageMenu'
import {
  EditToggleButton,
  PreviewToggleButton,
  SaveRecoveryActions,
  WordWrapButton,
} from './WorkspaceToolbarButtons'
import { recoveryActions, WorkspaceToolbarOverflowMenu } from './WorkspaceToolbarOverflowMenu'
import type { EditorToolbarActions, EditorToolbarState } from './workspace-toolbar-types'

function saveStatusLabel(status: SaveStatus) {
  if (status === 'saving') return 'Saving…'
  if (status === 'dirty') return 'Unsaved'
  if (status === 'conflict') return 'Changed on disk'
  if (status === 'error') return 'Save failed'
  return 'Saved'
}

function indentationLabel(fidelity: WorkspaceTextFileReadResult['fidelity']) {
  const size = String(fidelity.indentSize)
  return fidelity.indentStyle === 'tab' ? `Tabs: ${size}` : `Spaces: ${size}`
}

interface StatusPart {
  readonly key: string
  readonly node: ReactNode
}

/** What the toolbar says about the file, in the order it gives way: the last goes first. */
function statusParts(state: EditorToolbarState, file: WorkspaceTextFileReadResult) {
  const parts: StatusPart[] = []
  if (state.focusedEdit) {
    parts.push({
      key: 'status',
      node: (
        <>
          <Save className="size-3" />
          <span
            className={
              state.status === 'conflict' || state.status === 'error' ? 'text-error' : undefined
            }
            title={state.errorMessage ?? undefined}
          >
            {saveStatusLabel(state.status)}
          </span>
        </>
      ),
    })
  }
  parts.push({ key: 'lineEnding', node: state.lineEnding.toUpperCase() })
  parts.push({ key: 'indent', node: indentationLabel(file.fidelity) })
  return parts
}

function StatusText({
  parts,
  shown,
  measured = false,
}: {
  readonly parts: readonly StatusPart[]
  /** The parts that have room; every part when the room is not known yet. */
  readonly shown: ReadonlySet<string> | null
  /** The out-of-sight copy the row measures: the parts that have no room. */
  readonly measured?: boolean
}) {
  const wanted = (key: string) => (shown ? shown.has(key) !== measured : !measured)
  return parts.map((part, index) =>
    wanted(part.key) ? (
      <span key={part.key} className="flex shrink-0 items-center gap-1.5" data-fit={part.key}>
        {index > 0 ? <span aria-hidden="true">·</span> : null}
        {part.node}
      </span>
    ) : null,
  )
}

/** A control of the row, marked with the key the row measures its width under. */
function Slot({ fitKey, children }: { readonly fitKey: string; readonly children: ReactNode }) {
  return (
    <div data-fit={fitKey} className="flex shrink-0 items-center gap-1">
      {children}
    </div>
  )
}

/** The controls of the row, left to right. A key with no node is not in this toolbar. */
const ROW_ORDER = ['encoding', 'language', 'recovery', 'wrap', 'preview', 'overflow', 'edit']

interface ToolbarInput {
  readonly state: EditorToolbarState
  readonly actions: EditorToolbarActions
  readonly file: WorkspaceTextFileReadResult
  readonly fit: ToolbarFit | null
}

/** What each control draws as, by key. */
function controlNodes({ state, actions, file, fit }: ToolbarInput) {
  const compactEdit = fit?.compactEdit ?? false
  const overflowed = fit?.overflowed ?? []
  const nodes = new Map<string, ReactNode>()
  if (state.focusedEdit) {
    nodes.set(
      'encoding',
      <EncodingMenu
        encoding={state.encoding}
        onReopen={actions.onReopenEncoding}
        onSave={actions.onSaveEncoding}
      />,
    )
  }
  nodes.set(
    'language',
    <WorkspaceLanguageMenu
      language={state.language}
      filePath={file.path}
      compact
      onChange={actions.onLanguageChange}
      onAssociatePattern={actions.onAssociateLanguagePattern}
    />,
  )
  if (recoveryActions(state, actions).length > 0) {
    nodes.set('recovery', <SaveRecoveryActions state={state} actions={actions} />)
  }
  nodes.set('wrap', <WordWrapButton wordWrap={state.wordWrap} onToggle={actions.onToggleWrap} />)
  if (state.canPreview) {
    nodes.set(
      'preview',
      <PreviewToggleButton preview={state.preview} onToggle={actions.onTogglePreview} />,
    )
  }
  if (overflowed.length > 0) {
    nodes.set(
      'overflow',
      <WorkspaceToolbarOverflowMenu overflowed={overflowed} state={state} actions={actions} />,
    )
  }
  nodes.set(
    'edit',
    <EditToggleButton focusedEdit={state.focusedEdit} compact={compactEdit} actions={actions} />,
  )
  return nodes
}

/**
 * The controls the row does not show, as plain copies of what they would be: the row measures
 * them out of sight, so each can come back as soon as it fits.
 */
function hiddenNodes({ state, actions, fit }: ToolbarInput, live: ReadonlyMap<string, ReactNode>) {
  const nodes = new Map<string, ReactNode>()
  if (!fit) return nodes
  const away = new Set(fit.overflowed)
  for (const key of ['wrap', 'preview', 'recovery']) {
    if (away.has(key) && live.has(key)) nodes.set(key, live.get(key))
  }
  if (away.has('encoding') && state.focusedEdit) {
    nodes.set('encoding', <EncodingTrigger encoding={state.encoding} />)
  }
  if (away.size === 0) {
    nodes.set('overflow', <Button variant="ghost" size="icon-sm" tabIndex={-1} />)
  }
  if (fit.compactEdit) {
    nodes.set(
      'edit',
      <EditToggleButton focusedEdit={state.focusedEdit} compact={false} actions={actions} />,
    )
  }
  return nodes
}

/** The controls of the row that have room, in order. */
function visibleKeys(nodes: ReadonlyMap<string, ReactNode>, fit: ToolbarFit | null) {
  return ROW_ORDER.filter((key) => nodes.has(key) && !fit?.overflowed.includes(key))
}

export function WorkspaceFileEditorToolbar({
  state,
  actions,
  file,
}: {
  readonly state: EditorToolbarState
  readonly actions: EditorToolbarActions
  readonly file: WorkspaceTextFileReadResult
}) {
  const parts = statusParts(state, file)
  // The order a control leaves the row in when there is no room: the encoding first.
  const movable = [
    ...(state.focusedEdit ? ['encoding'] : []),
    'wrap',
    ...(state.canPreview ? ['preview'] : []),
    ...(recoveryActions(state, actions).length > 0 ? ['recovery'] : []),
  ]
  const { fit, barRef, controlsRef, measureRef } = useWorkspaceToolbarFit({
    fixed: ['language', 'edit'],
    movable,
    status: parts.map((part) => part.key),
  })
  const input = { state, actions, file, fit }
  const live = controlNodes(input)
  const hidden = hiddenNodes(input, live)
  const shownStatus = fit?.status ?? null
  return (
    <div
      ref={barRef}
      className="relative flex h-9 min-w-0 shrink-0 items-center gap-1.5 overflow-hidden border-b border-border px-2"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden whitespace-nowrap text-xs text-text-muted">
        <StatusText parts={parts} shown={shownStatus} />
      </div>
      <div ref={controlsRef} className="flex shrink-0 items-center gap-1">
        {visibleKeys(live, fit).map((key) => (
          <Slot key={key} fitKey={key === 'edit' && fit?.compactEdit ? 'edit-compact' : key}>
            {live.get(key)}
          </Slot>
        ))}
      </div>
      <div
        aria-hidden="true"
        inert
        className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
      >
        <div ref={measureRef} className="flex w-max items-center gap-1.5 whitespace-nowrap text-xs">
          <StatusText parts={parts} shown={shownStatus} measured />
          {ROW_ORDER.filter((key) => hidden.has(key)).map((key) => (
            <Slot key={key} fitKey={key}>
              {hidden.get(key)}
            </Slot>
          ))}
        </div>
      </div>
    </div>
  )
}
