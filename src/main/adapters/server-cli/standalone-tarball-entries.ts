import * as Effect from 'effect/Effect'
import { CliError } from '../../cli-error'
import type { ServerSystem } from './systemd-service'

/*
 * What `openwaggle update` accepts inside a verified release tarball before it extracts anything
 * (ADR 0095). The checksum says the file is the one the release published, not that its entries
 * are safe to extract, so every entry must sit inside the one root folder the release names: no
 * absolute name, no `..` component, no link whose target leaves the root, and only files,
 * folders and links. Links are resolved by their names alone, so a chain of them could still lead
 * out (`R/x/up -> ..`, `R/y -> x/up/..`, …, then `R/w/ESCAPED`): no entry may sit under a
 * symbolic link, and no link's target may pass through one. `tar -tzf` gives the names and `tar -tvzf` the type and link target of each,
 * in the same order, on GNU tar and on bsdtar alike.
 */

const MS_PER_SECOND = 1_000
const LIST_TIMEOUT_MS = 120 * MS_PER_SECOND
const ENTRY_TYPES = new Set(['-', 'd', 'l', 'h'])

interface ArchiveEntry {
  readonly name: string
  readonly type: string
  readonly target?: string
}

function lines(text: string) {
  return text.split('\n').filter((line) => line !== '')
}

/** The path's components without empty and `.` ones, or undefined when it climbs with `..`. */
function components(name: string) {
  const parts = name.split('/').filter((part) => part !== '' && part !== '.')
  return parts.includes('..') ? undefined : parts
}

/** Whether an archive path is the root folder or inside it. */
function insideRoot(name: string, root: string) {
  if (name.startsWith('/')) return false
  return components(name)?.[0] === root
}

/** An archive path without `.` components or a trailing slash, as links are compared. */
function normalized(name: string) {
  return name
    .split('/')
    .filter((part) => part !== '' && part !== '.')
    .join('/')
}

/** The symbolic link among `symlinks` that `name` sits under, if any. */
function linkAbove(name: string, symlinks: ReadonlySet<string>) {
  const parts = normalized(name).split('/')
  for (let length = 1; length < parts.length; length += 1) {
    const prefix = parts.slice(0, length).join('/')
    if (symlinks.has(prefix)) return prefix
  }
  return undefined
}

/**
 * Resolves a symbolic link's target against the folder that holds the link, or undefined when it
 * climbs above the archive or passes through another symbolic link.
 */
function resolveLinkTarget(linkName: string, target: string, symlinks: ReadonlySet<string>) {
  const resolved: string[] = []
  for (const part of [...linkName.split('/').slice(0, -1), ...target.split('/')]) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (resolved.length === 0) return undefined
      resolved.pop()
    } else {
      resolved.push(part)
      if (symlinks.has(resolved.join('/'))) return undefined
    }
  }
  return resolved.join('/')
}

/** One `tar -tv` line read for the entry `tar -t` named, or undefined when they do not match. */
function parseEntry(name: string, line: string) {
  const type = line.charAt(0)
  if (type !== 'l' && type !== 'h') {
    return line.endsWith(` ${name}`) ? ({ name, type } satisfies ArchiveEntry) : undefined
  }
  const marker = type === 'l' ? ` ${name} -> ` : ` ${name} link to `
  const at = line.indexOf(marker)
  if (at === -1) return undefined
  return { name, type, target: line.slice(at + marker.length) } satisfies ArchiveEntry
}

/** Pairs each name of `tar -t` with the type and link target its `tar -tv` line gives. */
function parseEntries(names: readonly string[], verbose: readonly string[]) {
  if (names.length !== verbose.length) return undefined
  const entries: ArchiveEntry[] = []
  for (const [index, name] of names.entries()) {
    const entry = parseEntry(name, verbose[index] ?? '')
    if (!entry) return undefined
    entries.push(entry)
  }
  return entries
}

function entryProblem(entry: ArchiveEntry, root: string, symlinks: ReadonlySet<string>) {
  if (!ENTRY_TYPES.has(entry.type)) return `${entry.name} is not a file, folder or link`
  if (!insideRoot(entry.name, root)) return `${entry.name} is outside ${root}/`
  const above = linkAbove(entry.name, symlinks)
  if (above !== undefined) return `${entry.name} sits under the link ${above}`
  if (entry.target === undefined) return undefined
  const target =
    entry.type === 'h'
      ? linkAbove(entry.target, symlinks) === undefined
        ? entry.target
        : undefined
      : entry.target.startsWith('/')
        ? undefined
        : resolveLinkTarget(entry.name, entry.target, symlinks)
  if (target === undefined || !insideRoot(target, root)) {
    return `${entry.name} links to ${entry.target}, outside ${root}/`
  }
  return undefined
}

/**
 * Why the listed entries may not be extracted into `root`, or undefined when every one may. A
 * listing it cannot pair up is refused too.
 */
export function tarballEntriesProblem(input: {
  readonly names: string
  readonly verbose: string
  readonly root: string
}) {
  const entries = parseEntries(lines(input.names), lines(input.verbose))
  if (!entries) return 'its listing could not be read'
  if (entries.length === 0) return 'it is empty'
  const symlinks = new Set(
    entries.filter((entry) => entry.type === 'l').map((entry) => normalized(entry.name)),
  )
  for (const entry of entries) {
    const problem = entryProblem(entry, input.root, symlinks)
    if (problem) return problem
  }
  return undefined
}

function listingFailure(tarballName: string, detail: string) {
  return new CliError(
    'internal',
    `Refusing to extract ${tarballName}: ${detail}. Nothing was installed.`,
  )
}

/** Lists the tarball and fails unless every entry may be extracted into `root`. */
export function checkTarballEntries(
  system: ServerSystem,
  input: { readonly tarballPath: string; readonly tarballName: string; readonly root: string },
) {
  return Effect.gen(function* () {
    const options = { timeoutMs: LIST_TIMEOUT_MS }
    // GNU tar translates " link to " in other locales.
    const list = (flags: string) =>
      system.exec('env', ['LC_ALL=C', 'tar', flags, input.tarballPath], options)
    const names = yield* list('-tzf')
    const verbose = yield* list('-tvzf')
    const failed = [names, verbose].find((outcome) => outcome.exitCode !== 0)
    if (failed) {
      return yield* Effect.fail(
        listingFailure(input.tarballName, failed.stderr.trim() || 'tar could not list it'),
      )
    }
    const problem = tarballEntriesProblem({
      names: names.stdout,
      verbose: verbose.stdout,
      root: input.root,
    })
    if (problem) return yield* Effect.fail(listingFailure(input.tarballName, problem))
  })
}
