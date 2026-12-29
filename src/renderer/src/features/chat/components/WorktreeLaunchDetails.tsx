import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { useChatDisplayTextFormatter } from './ChatDisplayPathContext'

function worktreeFolderName(worktreePath: string) {
  const normalized = worktreePath.replaceAll('\\', '/').replace(/\/+$/u, '')
  const segments = normalized.split('/').filter(Boolean)
  return segments.at(-1) ?? ''
}

interface MetadataRow {
  readonly label: string
  readonly value: string
}

function launchMetadataRows(launch: WorktreeLaunchSnapshot) {
  const rows: MetadataRow[] = []
  if (launch.baseRef) rows.push({ label: 'Base', value: launch.baseRef })
  if (launch.branch) rows.push({ label: 'Branch', value: launch.branch })
  if (launch.worktreePath) {
    const folder = worktreeFolderName(launch.worktreePath)
    if (folder) rows.push({ label: 'Folder', value: folder })
  }
  if (launch.setupAction?.actionName) {
    rows.push({ label: 'Setup', value: launch.setupAction.actionName })
  }
  return rows
}

/** Structured key-value summary + formatted log lines for an expanded worktree launch. */
export function WorktreeLaunchDetails({ launch }: { readonly launch: WorktreeLaunchSnapshot }) {
  const formatDisplayText = useChatDisplayTextFormatter()
  const rows = launchMetadataRows(launch)

  return (
    <div className="space-y-2">
      {rows.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-xs">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-text-tertiary">{row.label}</dt>
              <dd className="min-w-0 truncate text-text-secondary">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {launch.details.length > 0 ? (
        <div className="space-y-1 font-mono text-xs text-text-muted">
          {launch.details.map((detail) => (
            <div key={detail}>{formatDisplayText(detail)}</div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** Inline 4-line monospace live tail of project setup output while setup runs or after failure. */
export function WorktreeSetupOutputTail({
  lines,
}: {
  readonly lines: readonly string[] | undefined
}) {
  if (!lines || lines.length === 0) return null
  return (
    <section
      aria-label="Setup output"
      className="mt-2.5 rounded-lg border border-border bg-bg/70 px-3 py-2 font-mono text-xs leading-5 text-text-muted"
    >
      {lines.map((line, index) => (
        <div key={`${String(index)}:${line}`} className="truncate">
          {line}
        </div>
      ))}
    </section>
  )
}
