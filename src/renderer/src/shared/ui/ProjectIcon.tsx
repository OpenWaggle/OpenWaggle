import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { projectIconQueryOptions } from '@/queries/project-icon'
import { cn } from '@/shared/lib/cn'
import { isWideMonogram, projectHueIndex, projectMonogram } from '@/shared/lib/project-monogram'

const NO_MONOGRAM = '?'
const SIZE_CLASSES = { sm: 'size-3.5', md: 'size-4' } as const

/**
 * The icon of a project: an image the desktop found for it (an icon in its folder, else its Git
 * host owner's avatar), or its monogram. It draws the monogram first and swaps the image in when it
 * arrives, so a row never waits on a disk or network read. The image is shown only through an
 * `<img>`, an SVG included, so nothing in it runs. `name` is the project's displayed name, which
 * follows a rename; `path` picks its hue. `size` is 16px (`md`, the default) or 14px (`sm`, the sidebar).
 */
export function ProjectIcon({
  path,
  name,
  size = 'md',
}: {
  readonly path: string
  readonly name: string
  readonly size?: keyof typeof SIZE_CLASSES
}) {
  const icon = useQuery(projectIconQueryOptions(path))
  const [brokenSource, setBrokenSource] = useState<string | null>(null)
  const source = icon.data?.kind === 'image' ? icon.data.dataUrl : null

  if (source !== null && source !== brokenSource) {
    return (
      <img
        src={source}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-project-icon="image"
        onError={() => setBrokenSource(source)}
        className={cn(SIZE_CLASSES[size], 'shrink-0 rounded object-cover')}
      />
    )
  }

  const letters = projectMonogram(name) || NO_MONOGRAM
  return (
    <span
      aria-hidden="true"
      data-project-icon="monogram"
      data-hue={projectHueIndex(path)}
      data-size={size}
      data-wide={isWideMonogram(letters) ? 'true' : undefined}
      className={cn('project-monogram shrink-0 rounded', SIZE_CLASSES[size])}
    >
      <span>{letters}</span>
    </span>
  )
}
