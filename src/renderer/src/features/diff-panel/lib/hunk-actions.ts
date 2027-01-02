import type { GitFileDiff } from '@shared/types/git'
import type { ReviewAnnotation } from './code-view-items'

export interface LocalHunkActionHandlers {
  readonly canStageFile: (filePath: string) => boolean
  readonly canUnstageFile: (filePath: string) => boolean
  readonly canRevertFile: (filePath: string) => boolean
  readonly disabledReason?: string
  readonly onStageHunk: (filePath: string, hunkIndex: number) => void
  readonly onUnstageHunk: (filePath: string, hunkIndex: number) => void
  readonly onRevertHunk: (filePath: string, hunkIndex: number) => void
}

const HUNK_HEADER =
  /^@@ -(?<oldStart>\d+)(?:,(?<oldCount>\d+))? \+(?<newStart>\d+)(?:,(?<newCount>\d+))? @@/u
const RADIX = 10

/** What a section's action bar offers, as a short string so a change moves the annotation version. */
export function hunkActionFlags(filePath: string, hunkActions: LocalHunkActionHandlers) {
  const flags = {
    stage: hunkActions.canStageFile(filePath),
    unstage: hunkActions.canUnstageFile(filePath),
    revert: hunkActions.canRevertFile(filePath),
  }
  const key = `${flags.stage ? 'S' : ''}${flags.unstage ? 'U' : ''}${flags.revert ? 'R' : ''}${hunkActions.disabledReason === undefined ? '' : '!'}`
  return { ...flags, key }
}

const SIGNATURE_ROW_SEPARATOR = '\n'
const SIGNATURE_FIELD_SEPARATOR = '\t'

/**
 * What each file's section bars offer, as one string. The annotations depend on it and not on the
 * handlers themselves, which are new objects each render, so it is the memo key that keeps the
 * cards from re-rendering when nothing a bar shows changed.
 */
export function hunkActionsSignature(
  files: readonly GitFileDiff[],
  hunkActions: LocalHunkActionHandlers,
) {
  return files
    .map(
      (file) =>
        `${file.path}${SIGNATURE_FIELD_SEPARATOR}${hunkActionFlags(file.path, hunkActions).key}`,
    )
    .join(SIGNATURE_ROW_SEPARATOR)
}

/**
 * One action-bar annotation per section (`@@` hunk) of each file, anchored under the section's first
 * line: the additions side, or the deletions side for a section that only removes lines. An
 * annotation is a row Pierre lays out and virtualizes itself, so the bar survives scrolling and
 * re-rendering, which nodes added into Pierre's own columns did not.
 */
export function buildHunkActionAnnotations(files: readonly GitFileDiff[], signature: string) {
  const byPath = new Map<string, ReviewAnnotation[]>()
  if (signature === '') return byPath
  const keyByPath = new Map(
    signature.split(SIGNATURE_ROW_SEPARATOR).map((row) => {
      const [path = '', key = ''] = row.split(SIGNATURE_FIELD_SEPARATOR)
      return [path, key] as const
    }),
  )
  for (const file of files) {
    const key = keyByPath.get(file.path) ?? ''
    if (file.omitted !== undefined || key === '' || key === '!') continue
    const annotations: ReviewAnnotation[] = []
    let hunkIndex = 0
    for (const line of file.diff.split('\n')) {
      const header = HUNK_HEADER.exec(line)
      if (header === null) continue
      const { oldStart, newStart, newCount } = header.groups ?? {}
      const addsLines = Number.parseInt(newCount ?? '1', RADIX) > 0
      annotations.push({
        side: addsLines ? 'additions' : 'deletions',
        lineNumber: Number.parseInt((addsLines ? newStart : oldStart) ?? '1', RADIX),
        metadata: { kind: 'hunk-actions', filePath: file.path, hunkIndex, hunkActionsKey: key },
      })
      hunkIndex += 1
    }
    if (annotations.length > 0) byPath.set(file.path, annotations)
  }
  return byPath
}

/** Both maps' annotations per path, section bars after the comment and thread rows. */
export function mergeAnnotationsByPath(
  base: ReadonlyMap<string, readonly ReviewAnnotation[]>,
  extra: ReadonlyMap<string, readonly ReviewAnnotation[]>,
) {
  if (extra.size === 0) return base
  const merged = new Map(base)
  for (const [path, annotations] of extra) {
    merged.set(path, [...(merged.get(path) ?? []), ...annotations])
  }
  return merged
}
