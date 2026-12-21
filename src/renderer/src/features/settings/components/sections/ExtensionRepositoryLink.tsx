import { ExternalLink } from 'lucide-react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'

const logger = createRendererLogger('extensions')

/** `https://github.com/acme/tool` reads as `github.com/acme/tool`. */
function repositoryLabel(repository: string) {
  return repository.replace(/^https?:\/\//u, '')
}

/** The repository an installed extension came from, opened in the system browser (issue #671). */
export function ExtensionRepositoryLink({
  repository,
  extensionTitle,
}: {
  readonly repository: string | null
  readonly extensionTitle: string
}) {
  if (repository === null) {
    return null
  }

  return (
    <Button
      variant="link"
      size="none"
      className="mt-1 max-w-full gap-1 truncate text-xs"
      aria-label={`Open the repository of ${extensionTitle}`}
      title={repository}
      onClick={() => {
        api.openExternal(repository).catch((error: unknown) => {
          logger.warn('Failed to open an extension repository', { error: String(error) })
        })
      }}
    >
      {repositoryLabel(repository)}
      <ExternalLink className="size-3 shrink-0" />
    </Button>
  )
}
