/*
 * Pure path helpers for the "Clone and work on this" dialog (#702 story 69).
 * Handles both POSIX (`/`) and Windows (`\\`) paths safely in the renderer.
 */

const MAX_FOLDER_NAME_LENGTH = 255
const MAX_CONTROL_CODE = 0x1f
const DEL_CONTROL_CODE = 0x7f
const PATH_SEPARATOR_PATTERN = /[/\\]/u
const TRAILING_SEPARATORS = /[/\\]+$/u
const WINDOWS_DRIVE_ROOT = /^[a-zA-Z]:$/u

function hasControlCharacter(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= MAX_CONTROL_CODE || code === DEL_CONTROL_CODE) return true
  }
  return false
}

/** Parent directory of a project path, supporting both POSIX and Windows separators. */
export function parentDirectoryOf(projectPath: string | null | undefined) {
  if (!projectPath) return ''
  const trimmed = projectPath.trim()
  if (trimmed.length === 0) return ''
  const withoutTrailing = trimmed.replace(TRAILING_SEPARATORS, '')
  if (withoutTrailing.length === 0) return trimmed.startsWith('\\') ? '\\' : '/'
  const lastSlash = Math.max(withoutTrailing.lastIndexOf('/'), withoutTrailing.lastIndexOf('\\'))
  if (lastSlash < 0) return ''
  if (lastSlash === 0) return withoutTrailing[0] ?? '/'
  const parent = withoutTrailing.slice(0, lastSlash)
  if (WINDOWS_DRIVE_ROOT.test(parent)) return `${parent}${withoutTrailing[lastSlash] ?? '\\'}`
  return parent
}

/**
 * Default parent folder for cloning: the last remembered parent directory, else the parent folder
 * of the most recent project (or currently selected project).
 */
export function defaultCloneParentDirectory(settings: {
  readonly lastCloneParentDirectory: string | null
  readonly recentProjects: readonly string[]
  readonly projectPath: string | null
}) {
  const remembered = settings.lastCloneParentDirectory?.trim()
  if (remembered) return remembered
  return parentDirectoryOf(settings.recentProjects[0] ?? settings.projectPath)
}

/** Display preview of `parentDirectory` + `folderName` before Host inspection answers. */
export function joinDestinationPreview(parentDirectory: string, folderName: string) {
  const parent = parentDirectory.trim()
  const folder = folderName.trim()
  if (parent.length === 0 && folder.length === 0) return ''
  if (parent.length === 0) return folder
  if (folder.length === 0) return parent
  const separator = parent.includes('\\') && !parent.includes('/') ? '\\' : '/'
  const cleanParent = parent.endsWith('/') || parent.endsWith('\\') ? parent.slice(0, -1) : parent
  if (cleanParent.length === 0) return `${separator}${folder}`
  return `${cleanParent}${separator}${folder}`
}

/** Fast client-side destination validation before the debounced Host inspection runs. */
export function clientDestinationIssue(parentDirectory: string, folderName: string) {
  const parent = parentDirectory.trim()
  const folder = folderName.trim()
  if (parent.length === 0) return 'Choose a parent folder.'
  if (hasControlCharacter(parent)) return 'Parent folder contains invalid characters.'
  if (folder.length === 0) return 'Enter a folder name.'
  if (
    folder.length > MAX_FOLDER_NAME_LENGTH ||
    folder === '.' ||
    folder === '..' ||
    PATH_SEPARATOR_PATTERN.test(folder) ||
    hasControlCharacter(folder)
  ) {
    return 'Folder name must be a single folder name with no slashes or special characters.'
  }
  return null
}
