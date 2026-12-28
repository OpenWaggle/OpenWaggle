import type { FileTypeIconKind } from '@shared/utils/file-type-icon'
import {
  Braces,
  CodeXml,
  Database,
  Diff,
  File,
  FileArchive,
  FileAudio,
  FileSpreadsheet,
  FileText,
  FileType,
  Film,
  Folder,
  Image,
  type LucideIcon,
  Presentation,
  Terminal,
  Type,
} from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { ALIASED_CUSTOM_GLYPHS, CUSTOM_FILE_GLYPHS } from './file-type-icon-glyphs'
import { TONE_CLASS_BY_KIND } from './file-type-icon-tones'

const LUCIDE_ICON_BY_KIND: Partial<Record<FileTypeIconKind, LucideIcon>> = {
  audio: FileAudio,
  bash: Terminal,
  database: Database,
  default: File,
  diff: Diff,
  directory: Folder,
  font: Type,
  image: Image,
  json: Braces,
  pdf: FileType,
  powershell: Terminal,
  slides: Presentation,
  spreadsheet: FileSpreadsheet,
  text: FileText,
  video: Film,
  word: FileText,
  zip: FileArchive,
}

export function FileTypeIconGlyph({
  kind,
  className,
}: {
  readonly kind: FileTypeIconKind
  readonly className?: string
}) {
  const tone = TONE_CLASS_BY_KIND[kind]
  const resolvedClassName = cn('shrink-0', `file-icon-${tone}`, className)
  const glyphKey = ALIASED_CUSTOM_GLYPHS[kind] ?? kind
  const custom = CUSTOM_FILE_GLYPHS[glyphKey]
  if (custom) {
    return (
      <svg
        aria-hidden="true"
        data-file-icon={kind}
        viewBox={custom.viewBox}
        className={resolvedClassName}
      >
        {custom.body}
      </svg>
    )
  }
  const FallbackIcon = LUCIDE_ICON_BY_KIND[kind] ?? CodeXml
  return (
    <span className="contents" data-file-icon={kind}>
      <FallbackIcon aria-hidden="true" className={resolvedClassName} />
    </span>
  )
}
