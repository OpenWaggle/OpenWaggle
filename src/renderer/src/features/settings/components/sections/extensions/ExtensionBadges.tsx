import { formatExtensionDirectoryCount } from '@shared/extensions-directory/browse'
import { extensionReportUrl } from '@shared/extensions-directory/report'
import {
  EXTENSION_DIRECTORY_LABEL_TEXT,
  type ExtensionDirectoryCategory,
  type ExtensionDirectoryEntry,
  type ExtensionDirectoryLabel,
} from '@shared/extensions-directory/contract'
import {
  BadgeCheck,
  Bot,
  Brain,
  Download,
  FileText,
  Flag,
  Gauge,
  GitFork,
  Package,
  Palette,
  Plug,
  Server,
  Star,
  Workflow,
} from 'lucide-react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'

const logger = createRendererLogger('extensions')

const CATEGORY_ICONS = {
  memory: Brain,
  workflow: Workflow,
  usage: Gauge,
  providers: Plug,
  devops: Server,
  'preview-and-files': FileText,
  'agent-setup': Bot,
  themes: Palette,
  other: Package,
} satisfies Record<ExtensionDirectoryCategory, typeof Package>

/** The extension's tile: its category's icon. */
export function ExtensionCategoryIcon({
  category,
}: {
  readonly category: ExtensionDirectoryCategory
}) {
  const Icon = CATEGORY_ICONS[category]
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-md bg-bg-tertiary text-text-tertiary">
      <Icon className="size-4" aria-hidden="true" />
    </span>
  )
}

/** A fact about the entry, never a review (decision Q39). */
export function ExtensionLabelTag({ label }: { readonly label: ExtensionDirectoryLabel | null }) {
  if (label === null) return null
  const { text, description } = EXTENSION_DIRECTORY_LABEL_TEXT[label]
  if (label === 'by-openwaggle') {
    return (
      <span
        title={description}
        className="rounded bg-accent-fill/10 px-1.5 py-0.5 text-xs text-accent"
      >
        {text}
      </span>
    )
  }
  return (
    <span
      title={description}
      className="inline-flex items-center gap-1 rounded bg-bg-tertiary px-1.5 py-0.5 text-xs text-text-secondary"
    >
      <BadgeCheck className="size-3 text-success" aria-hidden="true" />
      {text}
    </span>
  )
}

/** GitHub stars and npm downloads over the last 30 days; an extension only on git has none. */
export function ExtensionPopularity({ entry }: { readonly entry: ExtensionDirectoryEntry }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-text-tertiary">
      {entry.stars === null ? null : (
        <span className="inline-flex items-center gap-1" title={`${entry.stars} GitHub stars`}>
          <Star className="size-3" aria-hidden="true" />
          <span aria-label={`${entry.stars} stars`}>
            {formatExtensionDirectoryCount(entry.stars)}
          </span>
        </span>
      )}
      {entry.monthlyDownloads === null ? null : (
        <span
          className="inline-flex items-center gap-1"
          title={`${entry.monthlyDownloads} npm downloads in the last 30 days`}
        >
          <Download className="size-3" aria-hidden="true" />
          <span aria-label={`${entry.monthlyDownloads} downloads a month`}>
            {formatExtensionDirectoryCount(entry.monthlyDownloads)}/mo
          </span>
        </span>
      )}
    </span>
  )
}

/** `https://github.com/acme/tool/tree/main/x` reads as `acme/tool`. */
function repositoryLabel(repository: string) {
  const path = repository.replace(/^https?:\/\/[^/]+\/?/u, '')
  const [owner, name] = path.split('/')
  return owner && name ? `${owner}/${name}` : repository.replace(/^https?:\/\//u, '')
}

/** The repository the extension lives in, opened in the system browser. */
export function RepositoryLink({
  repository,
  title,
}: {
  readonly repository: string | null
  readonly title: string
}) {
  if (repository === null) return null
  return (
    <Button
      variant="unstyled"
      className="relative z-10 inline-flex max-w-full items-center gap-1 truncate text-xs text-text-tertiary hover:text-accent"
      aria-label={`Open the repository of ${title}`}
      title={repository}
      onClick={() => {
        api.openExternal(repository).catch((error: unknown) => {
          logger.warn('Failed to open an extension repository', { error: String(error) })
        })
      }}
    >
      <GitFork className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{repositoryLabel(repository)}</span>
    </Button>
  )
}

/**
 * Report: opens the GitHub issue form for reporting a listed extension in the system browser,
 * filled in with the entry's name, id, repository and version (decision Q42).
 */
export function ReportExtensionLink({ entry }: { readonly entry: ExtensionDirectoryEntry }) {
  return (
    <Button
      variant="unstyled"
      className="relative z-10 inline-flex items-center gap-1 text-xs text-text-tertiary hover:text-accent"
      aria-label={`Report ${entry.name}`}
      title="Report this extension on GitHub"
      onClick={() => {
        api.openExternal(extensionReportUrl(entry)).catch((error: unknown) => {
          logger.warn('Failed to open an extension report', { error: String(error) })
        })
      }}
    >
      <Flag className="size-3 shrink-0" aria-hidden="true" />
      <span>Report</span>
    </Button>
  )
}
