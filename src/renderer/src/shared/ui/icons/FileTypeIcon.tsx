import { resolveFileTypeIcon } from '@shared/utils/file-type-icon'
import { FileTypeIconGlyph } from './FileTypeIconGlyph'

export function FileTypeIcon({
  path,
  kind = 'file',
  className,
}: {
  readonly path: string
  readonly kind?: 'file' | 'directory'
  readonly className?: string
}) {
  const iconKind = resolveFileTypeIcon(path, kind)
  return <FileTypeIconGlyph kind={iconKind} {...(className === undefined ? {} : { className })} />
}
