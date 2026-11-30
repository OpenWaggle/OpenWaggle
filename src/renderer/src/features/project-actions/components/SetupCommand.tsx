/** The command a Workspace setup runs, or a task reference's script and source. */
export function SetupCommand({ command }: { readonly command: string }) {
  return (
    <p className="flex min-w-0 items-baseline gap-2 text-xs text-text-tertiary">
      <span className="shrink-0">Setup command</span>
      <span className="truncate font-mono text-text-secondary" title={command}>
        {command}
      </span>
    </p>
  )
}
