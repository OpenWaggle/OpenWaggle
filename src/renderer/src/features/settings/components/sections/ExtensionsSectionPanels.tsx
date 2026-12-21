import { RefreshCw } from 'lucide-react'
import { Button } from '@/shared/ui/Button'

export function ExtensionsSectionHeading({
  projectCount,
  loading,
  onRefresh,
}: {
  readonly projectCount: number
  readonly loading: boolean
  readonly onRefresh: () => void
}) {
  const scopeSummary =
    projectCount > 0
      ? `Showing global scope plus ${projectCount} project scope${projectCount === 1 ? '' : 's'}.`
      : 'No projects found; showing global scope only.'

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold text-text-primary">Extensions</h2>
        <p className="max-w-190 text-xs leading-5 text-text-tertiary">
          Every extension OpenWaggle finds is on, in OpenWaggle and in the project it belongs to. An
          extension runs code on your computer with your permissions, at your own risk: install only
          extensions you trust.
        </p>
        <p className="text-xs text-text-muted">{scopeSummary}</p>
      </div>
      <Button disabled={loading} onClick={onRefresh} leftIcon={<RefreshCw className="size-3" />}>
        Refresh
      </Button>
    </div>
  )
}

export function ExtensionsErrorAlert({ message }: { readonly message: string | null }) {
  if (!message) {
    return null
  }

  return (
    <p
      role="alert"
      className="rounded-lg border border-error/25 bg-error/6 px-3 py-2 text-sm text-error-text"
    >
      {message}
    </p>
  )
}
