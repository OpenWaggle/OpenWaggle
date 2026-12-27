import { useQuery } from '@tanstack/react-query'
import { GitBranch } from 'lucide-react'
import { useState } from 'react'
import {
  sourceControlHostsQueryOptions,
  useSourceControlQueryFreshness,
} from '@/queries/source-control'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { ChangeRequestOpenDestinationSetting } from './ChangeRequestOpenDestinationSetting'
import { SourceControlAddHostForm } from './SourceControlAddHostForm'
import { SourceControlHostRow } from './SourceControlHostRow'

/** Settings → Connections → Source control: hosts, their providers and accounts, and where requests open. */
export function SourceControlSection() {
  // Signing in happens in a terminal outside Settings, so coming back re-reads the accounts.
  useSourceControlQueryFreshness()
  const hosts = useQuery(sourceControlHostsQueryOptions())
  const [adding, setAdding] = useState(false)
  const entries = hosts.data?.hosts ?? []
  return (
    <div className="space-y-3">
      <div className="space-y-1 p-1">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <GitBranch className="size-4 shrink-0 text-text-tertiary" aria-hidden="true" />
            <h3 className="text-base font-semibold text-text-primary">Source control</h3>
          </div>
          {adding ? null : (
            <Button variant="secondary" size="xs" onClick={() => setAdding(true)}>
              Add host…
            </Button>
          )}
        </div>
        {/* Under the title, beside the icon, so a narrow window gives the sentence the full width. */}
        <p className="max-w-180 pl-6.5 text-xs leading-5 text-text-tertiary">
          GitHub requests try a token saved here, then a token variable such as{' '}
          <code className="text-text-secondary">GH_TOKEN</code>, then your{' '}
          <code className="text-text-secondary">gh</code> sign-in. Checking out a pull request
          always uses <code className="text-text-secondary">gh</code>. TanStack Source requests try
          a token saved here, then <code className="text-text-secondary">SRC_TOKEN</code> on src's
          default host, then your <code className="text-text-secondary">src</code> sign-in. GitLab
          uses <code className="text-text-secondary">glab</code>.
        </p>
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-bg-card">
        {hosts.isError ? (
          <p role="alert" className="px-5 py-3 text-xs text-error-text">
            Could not load source control hosts: {ipcErrorMessage(hosts.error)}
          </p>
        ) : null}
        {hosts.isLoading ? (
          <p className="px-5 py-3 text-xs text-text-muted">Loading hosts…</p>
        ) : null}
        {hosts.isSuccess && entries.length === 0 && !adding ? (
          <p className="px-5 py-3 text-xs text-text-muted">No hosts yet.</p>
        ) : null}
        {entries.length > 0 ? (
          <ul aria-label="Source control hosts" className="@container/hosts">
            {entries.map((entry) => (
              <SourceControlHostRow key={entry.host} entry={entry} />
            ))}
          </ul>
        ) : null}
        {adding ? <SourceControlAddHostForm onDone={() => setAdding(false)} /> : null}
      </div>
      <ChangeRequestOpenDestinationSetting />
    </div>
  )
}
