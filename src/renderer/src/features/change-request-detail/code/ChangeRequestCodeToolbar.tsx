import { ExternalLink, FolderTree, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { DiffViewToolbar, useDiffViewOptions } from '@/features/diff-panel/components'
import { Button } from '@/shared/ui/Button'
import type { CodeListCutShort } from './ChangeRequestCodeTree'
import { fileCountText } from './code-tab-words'

interface CodeToolbarProps {
  /** The page's list beside the detail; null where it cannot sit there. */
  readonly list: { readonly hidden: boolean; readonly onToggle: () => void } | null
  /** The file tree in place of the file, on a narrow tab. */
  readonly tree: { readonly open: boolean; readonly id: string; readonly onToggle: () => void }
  readonly counts: CodeCounts
  readonly viewControls?: {
    readonly hideWhitespace: boolean
    readonly onToggleHideWhitespace: () => void
    readonly hideTests: boolean
    readonly onToggleHideTests: () => void
    readonly singleFileMode: boolean
    readonly onToggleSingleFileMode: () => void
    readonly allCollapsed: boolean
    readonly onToggleCollapseAll: () => void
  }
}

interface CodeCounts {
  /** Files read so far, and the request's count from its detail. */
  readonly loaded: number
  readonly total: number | null
  readonly listing: boolean
  readonly hasMore: boolean
  /** Files the person marked viewed on the host; null where the host keeps no such mark. */
  readonly viewedCount: number | null
  /** The list stops short of the request's files: the sentence, and the host's whole list. */
  readonly cutShort: CodeListCutShort | null
}

function countText({ loaded, total, listing, hasMore, cutShort }: CodeCounts) {
  if (!listing) return total === null ? '' : fileCountText(total, total)
  if (total === null && hasMore) return `${loaded.toLocaleString('en-US')} files so far`
  if (cutShort !== null) return `Only ${fileCountText(loaded, total)} listed`
  return fileCountText(loaded, total)
}

function ListToggle({
  hidden,
  onToggle,
}: {
  readonly hidden: boolean
  readonly onToggle: () => void
}) {
  const ListIcon = hidden ? PanelLeftOpen : PanelLeftClose
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      // One name with a pressed state; the tooltip says what a click does now.
      aria-label="Hide list"
      aria-pressed={hidden}
      title={hidden ? 'Show list' : 'Hide list'}
      onClick={onToggle}
    >
      <ListIcon className="size-3.5" aria-hidden="true" />
    </Button>
  )
}

/** The Code tab's toolbar: the page's list, the narrow tab's tree, counts and the diff's view. */
export function ChangeRequestCodeToolbar(props: CodeToolbarProps) {
  const { viewOptions, setDiffView, toggleWrapLines } = useDiffViewOptions()
  const { list, tree, counts } = props
  const viewed = counts.viewedCount
  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border px-2">
      {list === null ? null : <ListToggle hidden={list.hidden} onToggle={list.onToggle} />}
      <Button
        variant="ghost"
        className="@2xl/code:hidden"
        aria-expanded={tree.open}
        aria-controls={tree.id}
        leftIcon={<FolderTree className="size-3.5" aria-hidden="true" />}
        onClick={tree.onToggle}
      >
        Files
      </Button>
      <p className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-text-secondary tabular-nums">
        <span className="truncate" title={counts.cutShort?.text}>
          {countText(counts)}
        </span>
        {counts.cutShort === null ? null : (
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label={counts.cutShort.seeAll}
            title={counts.cutShort.seeAll}
            onClick={counts.cutShort.onSeeAll}
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </Button>
        )}
        {viewed === null || viewed === 0 ? null : (
          <span className="shrink-0 text-text-tertiary">
            · {viewed.toLocaleString('en-US')} viewed
          </span>
        )}
      </p>
      <DiffViewToolbar
        viewOptions={viewOptions}
        onSetDiffView={setDiffView}
        onToggleWrapLines={toggleWrapLines}
        {...(props.viewControls ?? {})}
      />
    </div>
  )
}
