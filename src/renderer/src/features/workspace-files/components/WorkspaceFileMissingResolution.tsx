import type { WorkspaceFileEntry } from '@shared/types/workspace-files'
import { Button } from '@/shared/ui/Button'
import { FileTypeIcon } from '@/shared/ui/icons/FileTypeIcon'

export type WorkspaceFileOpenHandler = (
  path: string,
  line?: number | null,
  options?: { readonly replace?: boolean },
) => void

export function WorkspaceFileAmbiguousMatches({
  requestedPath,
  line,
  matches,
  onSelect,
}: {
  readonly requestedPath: string
  readonly line: number | null
  readonly matches: readonly WorkspaceFileEntry[]
  readonly onSelect: (path: string) => void
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-4">
      <div className="w-full max-w-md rounded-lg border border-border bg-bg-secondary p-3.5">
        <p className="text-sm font-medium text-text-primary">
          Multiple files match <code className="font-mono text-xs">{requestedPath}</code>
        </p>
        <p className="mt-1 text-xs text-text-tertiary">
          Choose which file to open{line ? ` at line ${String(line)}` : ''}:
        </p>
        <ul className="mt-3 flex max-h-72 flex-col gap-1 overflow-auto">
          {matches.map((entry) => (
            <li key={entry.path}>
              <Button
                variant="unstyled"
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left font-mono text-xs leading-snug text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                title={entry.path}
                onClick={() => onSelect(entry.path)}
              >
                <FileTypeIcon path={entry.path} className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 break-all">{entry.path}</span>
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
