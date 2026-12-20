import { matchBy } from '@diegogbrisa/ts-match'
import type { SessionId } from '@shared/types/brand'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import { TurnDivider } from '@/features/waggle/components'
import { AGENT_BORDER_LEFT } from '@/features/waggle/lib'
import { cn } from '@/shared/lib/cn'
import { latestTurnIndex } from '../lib/changed-files-presentation'
import type { ChatRow, MessageChatRow, WaggleTurnChatRow } from '../lib/types-chat-row'
import { CustomMessageRow } from './AgentLoopCustomMessageRow'
import { InteractionEventRow } from './AgentLoopInteractionEventRow'
import { StatusRow } from './AgentLoopStatusRow'
import { BranchSummaryCard } from './BranchSummaryCard'
import { ChangedFilesCard } from './ChangedFilesCard'
import { ChatErrorDisplay } from './ChatErrorDisplay'
import type { ChatRowRenderContext } from './ChatRowRenderContext'
import { CompactionTimelineRow } from './CompactionTimelineRow'
import { FailedTurnNotice } from './FailedTurnNotice'
import { InterruptedRunNotice } from './InterruptedRunNotice'
import { RunStoppedNotice } from './RunStoppedNotice'
import { MemoryMarkerRow } from './MemoryMarkerRow'
import { MessageBubble } from './MessageBubble'
import { MovedToProjectDivider } from './MovedToProjectDivider'
import { TurnFoldRow } from './TurnFoldRow'
import { TurnReplyActions } from './TurnReplyActions'
import { WorktreeLaunchRow } from './WorktreeLaunchRow'

interface ChatRowRendererProps {
  row: ChatRow
  context?: ChatRowRenderContext
  sessionId?: SessionId | null
  extensionRegistry?: ExtensionContributionRegistryView | null
  extensionProjectPaths?: readonly string[]
  onOpenSettings?: () => void
  onRetry?: (content: string) => void
  onDismissError?: (message: string) => void
  onDismissInterruptedRun?: ChatRowRenderContext['actions']['onDismissInterruptedRun']
  onBranchFromMessage?: (messageId: string) => void
  onForkFromMessage?: (messageId: string) => void
  onToggleTurnFold?: (turnKey: string) => void
}

function fallbackContext(props: ChatRowRendererProps) {
  const extensions = {
    registry: props.extensionRegistry ?? null,
    projectPaths: props.extensionProjectPaths ?? [],
  }
  return {
    runtime: { sessionId: props.sessionId ?? null, extensions },
    extensions,
    turnsByAnchorNodeId: new Map(),
    actions: {
      ...(props.onDismissInterruptedRun === undefined
        ? {}
        : { onDismissInterruptedRun: props.onDismissInterruptedRun }),
      ...(props.onBranchFromMessage === undefined
        ? {}
        : { onBranchFromMessage: props.onBranchFromMessage }),
      ...(props.onForkFromMessage === undefined
        ? {}
        : { onForkFromMessage: props.onForkFromMessage }),
      ...(props.onToggleTurnFold === undefined ? {} : { onToggleTurnFold: props.onToggleTurnFold }),
    },
    ...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings }),
    ...(props.onRetry === undefined ? {} : { onRetry: props.onRetry }),
    onDismissError: props.onDismissError ?? (() => undefined),
  }
}

/** A settled turn's reply actions, at the end of the turn; only Copy while the Session runs. */
function ReplyActionsFooter({
  row,
  context,
}: {
  readonly row: MessageChatRow
  readonly context: ChatRowRenderContext
}) {
  if (!row.replyActions) return null
  return (
    <TurnReplyActions
      message={row.message}
      actions={context.actions}
      latest={row.replyActions === 'latest'}
      running={row.isRunActive || context.actions.copiesBlocked === true}
    />
  )
}

function MessageRow({
  row,
  context,
}: {
  readonly row: MessageChatRow
  readonly context: ChatRowRenderContext
}) {
  const turn = context.turnsByAnchorNodeId.get(row.message.id)
  return (
    <div className="group/turn-reply flex flex-col gap-6">
      {row.showTurnDivider && row.turnDividerProps && (
        <TurnDivider
          turnNumber={row.turnDividerProps.turnNumber}
          agentLabel={row.turnDividerProps.agentLabel}
          agentColor={row.turnDividerProps.agentColor}
          {...(row.turnDividerProps.agentModel === undefined
            ? {}
            : { agentModel: row.turnDividerProps.agentModel })}
        />
      )}
      <MessageBubble
        message={row.message}
        runtime={context.runtime}
        {...(row.waggle === undefined ? {} : { waggle: row.waggle })}
        run={{
          isStreaming: row.isStreaming,
          isRunActive: row.isRunActive,
          ...(row.assistantModel === undefined ? {} : { assistantModel: row.assistantModel }),
        }}
        presentation={{
          turnFolded: row.turnPresentation === 'folded',
          ...(row.turnPresentation === 'notes-only'
            ? { notesOnly: true, hideAgentLabel: true }
            : {}),
          replyActions: row.replyActions !== undefined,
        }}
        actions={context.actions}
      />
      {turn && context.actions.onOpenTurnDiff ? (
        <ChangedFilesCard
          sessionId={context.runtime.sessionId}
          turn={turn}
          isLatestTurn={turn.turnIndex === latestTurnIndex(context.turnsByAnchorNodeId)}
          anchorMessageId={row.message.id}
          onOpenTurnDiff={context.actions.onOpenTurnDiff}
        />
      ) : null}
      <ReplyActionsFooter row={row} context={context} />
    </div>
  )
}

function WaggleTurnRow({
  row,
  context,
}: {
  readonly row: WaggleTurnChatRow
  readonly context: ChatRowRenderContext
}) {
  // ADR 0034: every settled turn with a Turn diff renders a changed-files card, including waggle
  // agent turns (checkpoint anchors the run's terminal node), folded or expanded: its reply has
  // no View turn diff of its own (ADR 0055).
  const terminalMessageId = row.messages.find((messageRow) =>
    context.turnsByAnchorNodeId.has(messageRow.message.id),
  )?.message.id
  const turn = terminalMessageId ? context.turnsByAnchorNodeId.get(terminalMessageId) : undefined
  const reply = row.messages.find((messageRow) => messageRow.replyActions !== undefined)
  return (
    <section className="group/turn-reply flex flex-col gap-3" data-waggle-turn={row.id}>
      <TurnDivider
        turnNumber={row.turnDividerProps.turnNumber}
        agentLabel={row.turnDividerProps.agentLabel}
        agentColor={row.turnDividerProps.agentColor}
        {...(row.turnDividerProps.agentModel === undefined
          ? {}
          : { agentModel: row.turnDividerProps.agentModel })}
      />
      <div className={cn('flex flex-col gap-5 border-l-2 pl-4', AGENT_BORDER_LEFT[row.agentColor])}>
        {row.foldRow && context.actions.onToggleTurnFold ? (
          <TurnFoldRow
            row={row.foldRow}
            sessionId={context.runtime.sessionId}
            extensions={context.extensions}
            onToggleTurnFold={context.actions.onToggleTurnFold}
          />
        ) : null}
        {(row.folded
          ? row.messages.filter((messageRow) => messageRow.turnPresentation === 'folded')
          : row.messages
        ).map((messageRow) => (
          <MessageBubble
            key={messageRow.message.id}
            message={messageRow.message}
            runtime={context.runtime}
            {...(messageRow.waggle === undefined ? {} : { waggle: messageRow.waggle })}
            run={{
              isStreaming: messageRow.isStreaming,
              isRunActive: messageRow.isRunActive,
              ...(messageRow.assistantModel === undefined
                ? {}
                : { assistantModel: messageRow.assistantModel }),
            }}
            presentation={{
              hideAgentLabel: true,
              turnFolded: messageRow.turnPresentation === 'folded',
              replyActions: messageRow.replyActions !== undefined,
            }}
            actions={context.actions}
          />
        ))}
        {row.failure ? <FailedTurnNotice error={row.failure} /> : null}
        {turn && terminalMessageId && context.actions.onOpenTurnDiff ? (
          <ChangedFilesCard
            sessionId={context.runtime.sessionId}
            turn={turn}
            isLatestTurn={turn.turnIndex === latestTurnIndex(context.turnsByAnchorNodeId)}
            anchorMessageId={terminalMessageId}
            onOpenTurnDiff={context.actions.onOpenTurnDiff}
          />
        ) : null}
        {reply ? <ReplyActionsFooter row={reply} context={context} /> : null}
      </div>
    </section>
  )
}

export function ChatRowRenderer(props: ChatRowRendererProps) {
  const context = props.context ?? fallbackContext(props)
  return matchBy(props.row, 'type')
    .with('interrupted-run', (row) => (
      <InterruptedRunNotice
        runId={row.runId}
        branchId={row.branchId}
        runMode={row.runMode}
        model={row.model}
        interruptedAt={row.interruptedAt}
        hostStopped={row.hostStopped === true}
        // The window's own record has nothing on the Host to dismiss; the Host's record replaces it.
        {...(context.actions.onDismissInterruptedRun === undefined || row.windowRecord
          ? {}
          : { onDismiss: context.actions.onDismissInterruptedRun })}
      />
    ))
    .with('message', (row) => <MessageRow row={row} context={context} />)
    .with('turn-fold', (row) =>
      context.actions.onToggleTurnFold ? (
        <TurnFoldRow
          row={row}
          sessionId={context.runtime.sessionId}
          extensions={context.extensions}
          onToggleTurnFold={context.actions.onToggleTurnFold}
        />
      ) : null,
    )
    .with('worktree-launch', (row) => (
      <WorktreeLaunchRow launch={row.launch} sessionId={row.sessionId} />
    ))
    .with('waggle-turn', (row) => <WaggleTurnRow row={row} context={context} />)
    .with('branch-summary', (row) => <BranchSummaryCard summary={row.summary} />)
    .with('moved-to-project', (row) => <MovedToProjectDivider projectPath={row.projectPath} />)
    .with('run-stopped', (row) => <RunStoppedNotice stopper={row.stopper} />)
    .with('memory-marker', (row) => <MemoryMarkerRow marker={row.marker} />)
    .with('compaction-summary', (row) => (
      <CompactionTimelineRow
        accessible
        state={
          row.reason === 'threshold' || row.reason === 'overflow'
            ? 'automatic-complete'
            : row.reason === 'manual'
              ? 'manual-complete'
              : 'legacy-complete'
        }
      />
    ))
    .with('compaction-status', (row) => <CompactionTimelineRow state={row.state} />)
    .with('agent-loop-custom-message', (row) => (
      <CustomMessageRow row={row} extensions={context.extensions} />
    ))
    .with('phase-indicator', 'retry-status', (row) => (
      <StatusRow row={row} extensions={context.extensions} />
    ))
    .with('agent-loop-interaction', (row) => (
      <InteractionEventRow item={row.item} extensions={context.extensions} />
    ))
    .with('error', (row) => (
      <ChatErrorDisplay
        error={row.error}
        lastUserMessage={row.lastUserMessage}
        dismissedError={row.dismissedError}
        sessionId={row.sessionId}
        onDismiss={context.onDismissError}
        {...(context.onOpenSettings === undefined
          ? {}
          : { onOpenSettings: context.onOpenSettings })}
        {...(context.onRetry === undefined ? {} : { onRetry: context.onRetry })}
      />
    ))
    .exhaustive()
}
