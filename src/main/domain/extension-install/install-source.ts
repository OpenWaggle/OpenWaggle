/**
 * What `openwaggle extensions install <source>` and the install box accept (issue #671, ADR 0096):
 *
 * - `npm:<name>[@version]`, such as `npm:@scope/name@1.2.0`. An exact version is pinned.
 * - `git:<host>/<owner>/<repo>[@ref]`, or an https, http, ssh, git or `git@host:owner/repo` URL with an
 *   optional `#ref` (Pi's own `@ref` form works too). A ref is pinned.
 * - A path to a `.zip` file.
 * - A path to a folder, which runs from where it is.
 *
 * npm and git sources are fetched with Pi's package installer, which reads a git ref after `@`,
 * so a `#ref` is rewritten to that form (`piSource`).
 */

import { browsableRepositoryUrl } from './repository-url'

export type ExtensionInstallSource =
  | {
      readonly kind: 'npm'
      /** The source as given, without surrounding spaces. */
      readonly source: string
      /** What Pi's installer is given. */
      readonly piSource: string
      readonly packageName: string
      readonly version: string | null
      readonly pinned: boolean
    }
  | {
      readonly kind: 'git'
      readonly source: string
      readonly piSource: string
      readonly ref: string | null
      readonly pinned: boolean
      /** The browsable address of the clone URL, without the ref. */
      readonly repositoryUrl: string | null
    }
  | { readonly kind: 'zip'; readonly path: string }
  | { readonly kind: 'folder'; readonly path: string }

export type ExtensionInstallSourceParse =
  | { readonly ok: true; readonly source: ExtensionInstallSource }
  | { readonly ok: false; readonly message: string }

const NPM_PREFIX = 'npm:'
const GIT_PREFIX = 'git:'
const URL_SCHEME = /^(?:https?|ssh|git):\/\//i
/** A `git://` URL starts with `git:` too, but that is its scheme, not Pi's prefix. */
const GIT_PROTOCOL_URL = /^git:\/\//i
const SCP_LIKE = /^[\w.-]+@[^:/]+:(?!\/)/
const ZIP_EXTENSION = /\.zip$/i
/** An npm package name, scoped or not, as npm accepts it. */
const NPM_PACKAGE_NAME = /^(?:@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*$/
/** `1.2.3`, with an optional prerelease and build: what npm installs exactly. */
const EXACT_VERSION = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const MIN_GIT_SHORTHAND_SEGMENTS = 3

function refused(message: string) {
  return { ok: false, message } satisfies ExtensionInstallSourceParse
}

function parsed(source: ExtensionInstallSource) {
  return { ok: true, source } satisfies ExtensionInstallSourceParse
}

function splitNpmSpec(spec: string) {
  const versionSeparator = spec.startsWith('@') ? spec.indexOf('@', 1) : spec.indexOf('@')
  if (versionSeparator < 0) return { packageName: spec, version: null }
  return {
    packageName: spec.slice(0, versionSeparator),
    version: spec.slice(versionSeparator + 1),
  }
}

function parseNpmSource(source: string) {
  const spec = source.slice(NPM_PREFIX.length).trim()
  const { packageName, version } = splitNpmSpec(spec)
  if (!NPM_PACKAGE_NAME.test(packageName)) {
    return refused(
      `"${packageName}" is not an npm package name. Write npm:<name> or npm:<name>@<version>, such as npm:@scope/name@1.0.0.`,
    )
  }
  if (version !== null && version.trim().length === 0) {
    return refused(`The npm source "${source}" ends with @ but names no version.`)
  }
  return parsed({
    kind: 'npm',
    source,
    piSource: `${NPM_PREFIX}${spec}`,
    packageName,
    version,
    pinned: version !== null && EXACT_VERSION.test(version),
  })
}

/** Splits a trailing `#ref`, which Pi does not read, from a git source. */
function splitHashRef(source: string) {
  const hash = source.lastIndexOf('#')
  if (hash < 0) return { base: source, ref: null }
  const ref = source.slice(hash + 1)
  return { base: source.slice(0, hash), ref: ref.length > 0 ? ref : null }
}

/** The repository path, where Pi looks for `@ref`: after the host. */
function gitRepositoryPath(body: string) {
  if (URL_SCHEME.test(body)) {
    try {
      return new URL(body).pathname.replace(/^\/+/, '')
    } catch {
      return null
    }
  }
  if (SCP_LIKE.test(body)) return body.slice(body.indexOf(':') + 1)
  const segments = body.split('/')
  if (segments.length < MIN_GIT_SHORTHAND_SEGMENTS || segments.some((part) => !part)) return null
  return segments.slice(1).join('/')
}

function parseGitSource(source: string) {
  const { base, ref: hashRef } = splitHashRef(source)
  const hasPiPrefix = base.startsWith(GIT_PREFIX) && !GIT_PROTOCOL_URL.test(base)
  const body = hasPiPrefix ? base.slice(GIT_PREFIX.length).trim() : base
  const repositoryPath = gitRepositoryPath(body)
  if (repositoryPath === null || !repositoryPath.includes('/')) {
    return refused(
      `"${source}" is not a git repository. Write git:<host>/<owner>/<repo>[@tag], or an https or ssh URL with an optional #ref.`,
    )
  }
  const atIndex = repositoryPath.indexOf('@')
  const atRef = atIndex < 0 ? null : repositoryPath.slice(atIndex + 1)
  if (hashRef !== null && atRef !== null) {
    return refused(`"${source}" names a ref twice; keep either @${atRef} or #${hashRef}.`)
  }
  const ref = hashRef ?? (atRef && atRef.length > 0 ? atRef : null)
  const cloneUrl = atRef === null ? body : body.slice(0, body.length - atRef.length - 1)
  // Pi reads a git source without `git:` only as a protocol URL, and a ref only after `@`. It
  // strips a leading `git:` before anything else, so a `git://` URL keeps working only with the
  // prefix in front of it.
  return parsed({
    kind: 'git',
    source,
    piSource: `${GIT_PREFIX}${body}${hashRef === null ? '' : `@${hashRef}`}`,
    ref,
    pinned: ref !== null,
    repositoryUrl: browsableRepositoryUrl(cloneUrl),
  })
}

function isGitSource(source: string) {
  return source.startsWith(GIT_PREFIX) || URL_SCHEME.test(source) || SCP_LIKE.test(source)
}

export function parseExtensionInstallSource(rawSource: string) {
  const source = rawSource.trim()
  if (source.length === 0) return refused('Name an extension source to install.')
  if (source.startsWith(NPM_PREFIX)) return parseNpmSource(source)
  if (isGitSource(source)) return parseGitSource(source)
  if (/^[a-z][\w+.-]*:\/\//i.test(source)) {
    return refused(`"${source}" uses an address OpenWaggle cannot install from.`)
  }
  return parsed(
    ZIP_EXTENSION.test(source) ? { kind: 'zip', path: source } : { kind: 'folder', path: source },
  )
}

/**
 * A URL's user name and password, up to the last `@` before the path. `[^/?#\s]*` stops at the
 * path, so Pi's `@ref` after it is never taken for one.
 */
const URL_USERINFO = /(?<scheme>[a-z][\w+.-]*:\/\/)(?<userinfo>[^/?#\s]*)@/gi
const SSH_SCHEME = /(?:^|\+)ssh:\/\/$/i

/**
 * The source with the credentials of a URL in it removed, as `.installs.json` keeps it and `list`
 * prints it: a token or password never reaches a file someone may share. An `ssh://` user name
 * stays, since it is no secret and the clone needs it; its password goes. Other sources are
 * returned as they are.
 */
export function sourceWithoutCredentials(source: string) {
  return source.replace(URL_USERINFO, (_match, scheme: string, userinfo: string) => {
    if (!SSH_SCHEME.test(scheme)) return scheme
    const user = userinfo.split(':', 1)[0] ?? ''
    return user.length === 0 ? scheme : `${scheme}${user}@`
  })
}

/** Whether a missing folder source reads like an npm package name written without `npm:`. */
export function looksLikeNpmPackageName(source: string) {
  return NPM_PACKAGE_NAME.test(source)
}
