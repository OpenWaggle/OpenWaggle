import type { RepositoryPublishResult } from '@shared/types/repository-publish'
import { AlertTriangle, CheckCircle2, ExternalLink } from 'lucide-react'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'

function openUrl(url: string) {
  void api.openExternal(url).catch(() => undefined)
}

export function PublishResultView({
  result,
  onClose,
}: {
  readonly result: Extract<
    RepositoryPublishResult,
    { readonly status: 'published' | 'partial-failure' }
  >
  readonly onClose: () => void
}) {
  const fullName = `${result.repository.owner}/${result.repository.repository}`
  if (result.status === 'published') {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-md border border-border bg-bg-tertiary px-3 py-3 text-xs">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="font-medium text-text-primary">
              Published <span className="font-mono">{fullName}</span> ({result.visibility})
            </p>
            <p className="text-text-secondary">
              Added remote <span className="font-mono text-text-primary">{result.remoteName}</span>{' '}
              and pushed <span className="font-mono text-text-primary">{result.branch}</span>.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<ExternalLink className="size-3.5" aria-hidden="true" />}
            onClick={() => openUrl(result.webUrl)}
          >
            Open repository
          </Button>
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-md border border-warning/40 bg-bg-tertiary px-3 py-3 text-xs"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0 space-y-1.5">
          <p className="font-medium text-text-primary">
            Repository <span className="font-mono">{fullName}</span> was created, but{' '}
            {result.stage === 'remote-add'
              ? `remote "${result.remoteName}" could not be added.`
              : `pushing "${result.branch}" failed.`}
          </p>
          <p className="text-text-secondary">
            {result.remoteAdded
              ? `Remote "${result.remoteName}" is configured in this repository. Fix the push error below and push "${result.branch}" again.`
              : `Remote "${result.remoteName}" was not added to local Git config.`}
          </p>
          <p className="break-words text-error-text">{result.message}</p>
        </div>
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<ExternalLink className="size-3.5" aria-hidden="true" />}
          onClick={() => openUrl(result.webUrl)}
        >
          Open created repository
        </Button>
        <Button variant="primary" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  )
}
