import { SKILL_COMMAND_PREFIX } from '@shared/utils/skill-id'
import { Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useOpenWorkspaceFile } from '@/features/workspace-files/hooks'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { FileTypeIcon } from '@/shared/ui/icons/FileTypeIcon'
import { useWorkspaceFileLinkPrefetch } from './ChatDisplayPathContext'

const ICON_SIZE = 12

/**
 * Matches composer references at a word boundary. File references accept paths; skill references
 * are Pi's namespaced `/skill:<name>` form, or the bare `/name` an older draft carries.
 */
const COMPOSER_REFERENCE_REGEX =
  /(?:^|\s)(@\S+|\/skill:[a-z0-9][a-z0-9-_]*|\/[a-z0-9][a-z0-9-_]*)(?=$|\s|[.,!?;:)\]}>'"])/gi
const TRAILING_FILE_REFERENCE_PUNCTUATION = /[.,!?;:)\]}>'"]+$/u

/**
 * Splits text into an array of ReactNode items, replacing composer references
 * with inline file or skill chips. Plain text segments are returned as strings.
 */
export function renderTextWithMentions(text: string) {
  const parts: ReactNode[] = []
  let lastIndex = 0
  let key = 0

  for (const match of text.matchAll(COMPOSER_REFERENCE_REGEX)) {
    const fullMatch = match[0]
    const rawReference = match[1]
    if (!rawReference) continue
    const reference = rawReference.startsWith('@')
      ? rawReference.replace(TRAILING_FILE_REFERENCE_PUNCTUATION, '')
      : rawReference
    if (reference === '@') continue
    const matchStart = match.index + (fullMatch.length - rawReference.length)

    if (matchStart > lastIndex) {
      parts.push(text.slice(lastIndex, matchStart))
    }

    key += 1
    parts.push(
      reference.startsWith('@') ? (
        <FileReferenceChip key={key} reference={reference} />
      ) : (
        <SkillReferenceChip key={key} reference={reference} />
      ),
    )

    lastIndex = matchStart + reference.length
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex))
  }

  return parts
}

function FileReferenceChip({ reference }: { readonly reference: string }) {
  const openWorkspaceFile = useOpenWorkspaceFile()
  const filePath = reference.slice(1)
  const prefetchHandlers = useWorkspaceFileLinkPrefetch(filePath)
  const slashIndex = filePath.lastIndexOf('/')
  const basename = slashIndex >= 0 ? filePath.slice(slashIndex + 1) : filePath

  return (
    <Button
      variant="unstyled"
      className={`${referenceChipClassName()} hover:bg-accent-fill/20`}
      title={`Open ${filePath}`}
      onPointerEnter={prefetchHandlers.onPointerEnter}
      onPointerLeave={prefetchHandlers.onPointerLeave}
      onPointerDown={prefetchHandlers.onPointerDown}
      onFocus={prefetchHandlers.onFocus}
      onClick={() => openWorkspaceFile(filePath)}
    >
      <FileTypeIcon path={filePath} className="size-3.5 shrink-0" />
      <span>{basename}</span>
    </Button>
  )
}

function SkillReferenceChip({ reference }: { readonly reference: string }) {
  return (
    <span className={referenceChipClassName()} title={reference}>
      <Sparkles size={ICON_SIZE} className="shrink-0" />
      <span>{skillReferenceName(reference)}</span>
    </span>
  )
}

/** The skill a serialized reference names, without Pi's `/skill:` prefix or the bare `/`. */
function skillReferenceName(reference: string) {
  return reference.startsWith(SKILL_COMMAND_PREFIX)
    ? reference.slice(SKILL_COMMAND_PREFIX.length)
    : reference.slice(1)
}

function referenceChipClassName() {
  return cn(
    'bg-accent-fill/10 text-accent rounded px-1.5 py-0.5 text-sm',
    'inline-flex items-center gap-1',
    'select-none cursor-default',
  )
}
