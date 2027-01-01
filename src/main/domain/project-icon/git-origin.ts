import { namedGroups } from '@shared/utils/regex-named-groups'
import { parseRemoteLocation } from '../../services/source-control/remote-location'

const SECTION_HEADER =
  /^\[\s*(?<name>[A-Za-z0-9.-]+)(?:\s+"(?<subsection>(?:[^"\\]|\\.)*)")?\s*\]\s*(?<rest>.*)$/u
const KEY_VALUE = /^(?<key>[A-Za-z][A-Za-z0-9-]*)\s*=\s*(?<value>.*)$/u
const GIT_DIR_POINTER = /^gitdir:\s*(?<folder>.+?)\s*$/u
const GITHUB_HOSTS = new Set(['github.com', 'ssh.github.com'])
/** GitHub user and organisation names: letters, digits and single hyphens, at most 39 long. */
const GITHUB_OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/u
const ORIGIN_REMOTE = 'origin'
const REMOTE_SECTION = 'remote'
const URL_KEY = 'url'
const MIN_QUOTED_LENGTH = 2

function unquote(value: string) {
  const trimmed = value.trim()
  return trimmed.length >= MIN_QUOTED_LENGTH && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed
}

function urlOf(assignment: string) {
  const pair = namedGroups(KEY_VALUE.exec(assignment), ['key', 'value'])
  return pair?.key?.toLowerCase() === URL_KEY ? unquote(pair.value ?? '') : null
}

function isComment(line: string) {
  return line === '' || line.startsWith('#') || line.startsWith(';')
}

/** The `url` of `[remote "origin"]` in a Git config file, or null. */
export function originUrlFromGitConfig(text: string) {
  let inOrigin = false
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (isComment(line)) continue
    const header = namedGroups(SECTION_HEADER.exec(line), ['name', 'subsection', 'rest'])
    if (header !== null) {
      inOrigin =
        header.name?.toLowerCase() === REMOTE_SECTION && header.subsection === ORIGIN_REMOTE
      const inline = inOrigin ? urlOf((header.rest ?? '').trim()) : null
      if (inline !== null) return inline
      continue
    }
    const url = inOrigin ? urlOf(line) : null
    if (url !== null) return url
  }
  return null
}

/** The folder a worktree's `.git` file points to, as written there; null when it is no pointer. */
export function gitDirFromPointerFile(text: string) {
  const firstLine = text.split(/\r?\n/u)[0] ?? ''
  return namedGroups(GIT_DIR_POINTER.exec(firstLine), ['folder'])?.folder ?? null
}

/**
 * The owner of a repository on github.com (and only there) from a remote URL: `git@github.com:o/r`,
 * `https://github.com/o/r.git` and `ssh://git@github.com/o/r`. Any other host, a nested path or a
 * name GitHub would not accept gives null.
 */
export function githubOwnerFromRemoteUrl(remoteUrl: string) {
  const location = parseRemoteLocation(remoteUrl)
  if (location === null || !GITHUB_HOSTS.has(location.host)) return null
  if (location.hasAtOwnerPrefix || location.owner.includes('/')) return null
  return GITHUB_OWNER.test(location.owner) ? location.owner : null
}
