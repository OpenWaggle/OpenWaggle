import { runningWorkersLabel } from '@shared/domain/running-workers'
import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { ChessQueen, GitCompareArrows, Pickaxe } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { projectName } from '@/shared/lib/format'
import { showRunningWorkers } from '@/shared/lib/right-panel-surfaces'
import { Button } from '@/shared/ui/Button'

/** What the header's second line names; absent for an independent Session. */
export interface HeaderSessionIdentityValue {
  readonly role?: 'queen' | 'worker'
  readonly agentDefinitionName?: string
  /** Workers below this Session with a live Run (ADR 0065); absent or zero hides the line. */
  readonly runningWorkerCount?: number
}

/**
 * The second line's content for the open Session: its Hive role, Agent definition and Running
 * Workers, or nothing for an independent Session without an Agent definition.
 */
export function headerSessionIdentity(
  sessions: readonly SessionSummary[],
  activeSessionId: SessionId | null,
  running: number,
) {
  const lineage = sessions.find((session) => session.id === activeSessionId)?.lineage
  if (!lineage) return undefined
  if (lineage.role === 'independent') {
    return lineage.agentDefinitionName
      ? { agentDefinitionName: lineage.agentDefinitionName }
      : undefined
  }
  return {
    role: lineage.role,
    ...(lineage.agentDefinitionName ? { agentDefinitionName: lineage.agentDefinitionName } : {}),
    ...(running > 0 ? { runningWorkerCount: running } : {}),
  }
}

/** Each Hive role's icon, name and hint on the second line. */
const HIVE_ROLES = {
  queen: { Icon: ChessQueen, name: 'Queen', title: 'Queen Session: coordinates this Hive' },
  worker: {
    Icon: Pickaxe,
    name: 'Worker',
    title: 'Worker Session: reports through its Hive lineage',
  },
}

/**
 * The quiet second line naming the Session's Hive role and Agent definition. With `windowHandle`,
 * in a header that is its window's handle, its text drags the window and only its button does not.
 */
export function HeaderSessionIdentity({
  sessionIdentity,
  indented = true,
  windowHandle = false,
}: {
  readonly sessionIdentity: HeaderSessionIdentityValue
  /** Under a title that follows the main header's `#` icon. */
  readonly indented?: boolean
  readonly windowHandle?: boolean
}) {
  const role = sessionIdentity.role ? HIVE_ROLES[sessionIdentity.role] : undefined

  return (
    <div
      className={cn(
        'mt-0.5 flex min-h-4 items-center gap-1.5 text-xs text-text-tertiary',
        !windowHandle && 'no-drag',
        indented && 'ml-5',
      )}
      data-qa="header-session-identity"
      title={role?.title ?? `Agent definition: ${sessionIdentity.agentDefinitionName ?? 'default'}`}
    >
      {role ? (
        <>
          <role.Icon className="size-3 shrink-0 text-accent" />
          <span className="font-medium text-text-secondary">{role.name}</span>
        </>
      ) : null}
      {sessionIdentity.agentDefinitionName ? (
        <>
          {role ? <span className="text-text-muted">·</span> : null}
          <span className="truncate">{sessionIdentity.agentDefinitionName}</span>
        </>
      ) : null}
      <HeaderRunningWorkers count={sessionIdentity.runningWorkerCount ?? 0} />
    </div>
  )
}

/**
 * Why a parent looks idle while its sidebar row reads Working (ADR 0065): its Workers still run.
 * It opens the Hive panel listing only them, under the Running only filter (#639), and offers no
 * stop control: interrupting descendants is a deliberate act, not a status line's.
 */
function HeaderRunningWorkers({ count }: { readonly count: number }) {
  if (count === 0) return null
  const label = runningWorkersLabel(count)
  return (
    <>
      <span className="text-text-muted">·</span>
      <Button
        variant="unstyled"
        type="button"
        data-qa="header-running-workers"
        aria-label={`${label}, show them in the Hive panel`}
        title="Show running Workers in the Hive panel"
        onClick={showRunningWorkers}
        className="no-drag inline-flex shrink-0 items-center gap-1 rounded px-0.5 text-progress hover:bg-bg-hover"
      >
        {/* The pulse runs on an HTML box, not the SVG, so it stays on the compositor. */}
        <span className="grid size-3 place-items-center animate-pulse motion-reduce:animate-none">
          <GitCompareArrows aria-hidden="true" className="size-3" />
        </span>
        <span className="tabular-nums">{label}</span>
      </Button>
    </>
  )
}

/**
 * Where the Session works: its branch, then its project. A Chat belongs to no project (ADR 0076),
 * so it shows none. The main header and a wide Session pop-out show it; in the pop-out, whose
 * header is its window's handle (`windowHandle`), both drag the window.
 */
export function HeaderSessionPlace({
  branchName,
  projectPath,
  windowHandle = false,
}: {
  readonly branchName: string | null
  readonly projectPath: string | null
  readonly windowHandle?: boolean
}) {
  const currentProjectName = projectName(projectPath)
  return (
    <>
      {branchName ? (
        <span
          data-qa="header-session-branch"
          className={cn(
            !windowHandle && 'no-drag',
            'min-w-0 max-w-40 shrink truncate text-xs text-text-tertiary',
          )}
          title={branchName}
        >
          / {branchName}
        </span>
      ) : null}
      {projectPath ? (
        <span
          data-qa="header-session-project"
          className={cn(
            !windowHandle && 'no-drag',
            'flex h-5 max-w-36 shrink-0 items-center truncate rounded border border-border bg-bg-tertiary px-2 text-xs text-text-secondary',
          )}
          title={currentProjectName}
        >
          <span className="truncate">{currentProjectName}</span>
        </span>
      ) : null}
    </>
  )
}
