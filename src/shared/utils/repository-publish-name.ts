import type { SourceControlProviderId } from '@shared/types/change-request'

const MAX_REPO_NAME_LENGTH = 100
const MAX_CONTROL_CODE = 0x1f
const DEL_CONTROL_CODE = 0x7f
const REPOSITORY_NAME_PATTERN = /^[A-Za-z0-9._-]+$/u
const FORBIDDEN_OWNER_CHAR = /[\s@?#\\]/u

function hasControlCharacter(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= MAX_CONTROL_CODE || code === DEL_CONTROL_CODE) return true
  }
  return false
}

/** Validates a new repository name and returns a human-readable error or null when valid. */
export function validateRepositoryPublishName(raw: string) {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return 'Enter a repository name.'
  if (trimmed.length > MAX_REPO_NAME_LENGTH) {
    return `Repository name must be at most ${MAX_REPO_NAME_LENGTH} characters.`
  }
  if (trimmed === '.' || trimmed === '..') {
    return 'Repository name cannot be "." or "..".'
  }
  if (trimmed.startsWith('.') || trimmed.endsWith('.')) {
    return 'Repository name cannot start or end with a period.'
  }
  if (trimmed.toLowerCase().endsWith('.git')) {
    return 'Repository name cannot end with ".git".'
  }
  if (!REPOSITORY_NAME_PATTERN.test(trimmed)) {
    return 'Use only letters, numbers, hyphens, underscores, and periods.'
  }
  return null
}

/** Produces a safe default repository name from a local folder basename. */
export function suggestRepositoryName(folderName: string) {
  const sanitized = folderName
    .trim()
    .replace(/\.git$/iu, '')
    .replace(/[^A-Za-z0-9._-]+/gu, '-')
    .replace(/^[.-]+|[.-]+$/gu, '')
    .slice(0, MAX_REPO_NAME_LENGTH)
  return sanitized.length > 0 ? sanitized : 'repository'
}

function isValidOwnerSegment(segment: string) {
  if (segment.length === 0 || segment === '.' || segment === '..') return false
  if (segment.includes('/') || FORBIDDEN_OWNER_CHAR.test(segment)) return false
  return !hasControlCharacter(segment)
}

/** Validates an owner name: single segment for GitHub/TanStack Source, nested path allowed for GitLab. */
export function isValidPublishOwner(provider: SourceControlProviderId, owner: string) {
  if (provider !== 'gitlab') return isValidOwnerSegment(owner)
  if (owner.length === 0 || owner.startsWith('/') || owner.endsWith('/')) return false
  return owner.split('/').every(isValidOwnerSegment)
}
