import type { AgentDefinitionImportDiscoveryError } from '@shared/types/agent-definition-management'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import {
  type BoundedDirectoryEntry,
  readDirectoryEntriesUpTo,
} from '../adapters/protected-files/bounded-directory'
import {
  failureCode,
  failureMessage,
  isNotFound,
  withFileSystem,
} from '../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { mapWithConcurrency } from '../utils/map-with-concurrency'
import { isPathInsideDirectory } from '../utils/project-path-validation'
import type { ForeignAgentDefinitionRoot } from './agent-definition-import-roots'

/**
 * Limits of one scan. Each file is also read through `readBoundedAgentDefinitionSource` (1 MiB).
 * Three of the tools allow subfolders, so a scan goes three folders deep.
 */
export const AGENT_DEFINITION_DISCOVERY_LIMITS = {
  maxFiles: 200,
  maxEntriesPerFolder: 1_000,
  maxDepth: 3,
} as const

export type AgentDefinitionDiscoveryLimits = {
  readonly [Key in keyof typeof AGENT_DEFINITION_DISCOVERY_LIMITS]: number
}

/** File system calls in flight at once, so a large folder never exhausts file descriptors. */
export const FILE_SYSTEM_CONCURRENCY = 8

type ScanError = AgentDefinitionImportDiscoveryError

/** A folder to read; `segments` is its path below the root, which orders what it holds. */
interface Folder {
  readonly rootIndex: number
  readonly root: ForeignAgentDefinitionRoot
  readonly canonicalRoot: string
  readonly directory: string
  readonly segments: readonly string[]
  readonly depth: number
}

interface Found {
  readonly rootIndex: number
  readonly root: ForeignAgentDefinitionRoot
  readonly sourcePath: string
  readonly segments: readonly string[]
}

interface ScanResult {
  readonly found: readonly Found[]
  readonly errors: readonly ScanError[]
  readonly truncated: boolean
}

const EMPTY_SCAN: ScanResult = { found: [], errors: [], truncated: false }

function mergeScans(scans: readonly ScanResult[]) {
  const merged: ScanResult = {
    found: scans.flatMap((scan) => scan.found),
    errors: scans.flatMap((scan) => scan.errors),
    truncated: scans.some((scan) => scan.truncated),
  }
  return merged
}

/** Nothing at the path, or a file where a folder was expected (a bounded read fails with Node's error). */
function isMissing(error: unknown) {
  const code = failureCode(error)
  return isNotFound(error) || code === 'ENOENT' || code === 'ENOTDIR'
}

export function scanError(root: ForeignAgentDefinitionRoot, sourcePath: string, error: unknown) {
  const reported: ScanError = {
    sourcePath,
    sourceTool: root.sourceTool,
    message: failureMessage(error),
  }
  return reported
}

/**
 * A link is followed only to a regular file inside the same folder; a link that leaves it (to
 * `~/.ssh`, say) is reported and never read. Links to folders are not followed.
 */
async function linkedFile(folder: Folder, entry: BoundedDirectoryEntry) {
  const linkPath = platformPath().join(folder.directory, entry.name)
  try {
    const target = await runPlatformEffect(realPathAsStored(linkPath))
    if (!isPathInsideDirectory(folder.canonicalRoot, target)) {
      throw new Error('The link points outside its Agent folder, so it was not read.')
    }
    const targetInfo = await withFileSystem((fs) => fs.stat(target))
    if (targetInfo.type !== 'File') throw new Error('The link does not point to a file.')
    const found: Found = { ...foundIn(folder, entry), sourcePath: target }
    return { found: [found], errors: [], truncated: false } satisfies ScanResult
  } catch (error) {
    return { ...EMPTY_SCAN, errors: [scanError(folder.root, linkPath, error)] } satisfies ScanResult
  }
}

function foundIn(folder: Folder, entry: BoundedDirectoryEntry) {
  const found: Found = {
    rootIndex: folder.rootIndex,
    root: folder.root,
    sourcePath: platformPath().join(folder.directory, entry.name),
    segments: [...folder.segments, entry.name],
  }
  return found
}

/** At most `maxEntriesPerFolder` entries; a missing folder holds none. */
async function folderEntries(folder: Folder, limits: AgentDefinitionDiscoveryLimits) {
  try {
    const read = await readDirectoryEntriesUpTo(folder.directory, limits.maxEntriesPerFolder)
    return { ...read, errors: [] }
  } catch (error) {
    const errors = isMissing(error) ? [] : [scanError(folder.root, folder.directory, error)]
    return { entries: [], truncated: false, errors }
  }
}

async function scanFolder(folder: Folder, limits: AgentDefinitionDiscoveryLimits) {
  const read = await folderEntries(folder, limits)
  const visible = read.entries.filter((entry) => !entry.name.startsWith('.'))
  const subfolders: Folder[] =
    folder.depth + 1 < limits.maxDepth
      ? visible
          .filter((entry) => entry.kind === 'directory')
          .map((entry) => ({
            ...folder,
            directory: platformPath().join(folder.directory, entry.name),
            segments: [...folder.segments, entry.name],
            depth: folder.depth + 1,
          }))
      : []
  const agentFiles = visible.filter((entry) =>
    entry.name.toLowerCase().endsWith(folder.root.extension),
  )
  const files: ScanResult = {
    found: agentFiles
      .filter((entry) => entry.kind === 'file')
      .map((entry) => foundIn(folder, entry)),
    errors: read.errors,
    truncated: read.truncated,
  }
  const links = await mapWithConcurrency(
    agentFiles.filter((entry) => entry.kind === 'symbolic-link'),
    FILE_SYSTEM_CONCURRENCY,
    (entry) => linkedFile(folder, entry),
  )
  return { scan: mergeScans([files, ...links]), subfolders }
}

/** Reads the folders one level at a time, a bounded number at once, then the next level. */
async function scanLevel(
  folders: readonly Folder[],
  limits: AgentDefinitionDiscoveryLimits,
  scanned: ScanResult,
): Promise<ScanResult> {
  if (folders.length === 0) return scanned
  const level = await mapWithConcurrency(folders, FILE_SYSTEM_CONCURRENCY, (folder) =>
    scanFolder(folder, limits),
  )
  return scanLevel(
    level.flatMap((folder) => folder.subfolders),
    limits,
    mergeScans([scanned, ...level.map((folder) => folder.scan)]),
  )
}

async function rootFolder(root: ForeignAgentDefinitionRoot, rootIndex: number) {
  try {
    const canonicalRoot = await runPlatformEffect(realPathAsStored(root.directory))
    const folder: Folder = {
      rootIndex,
      root,
      canonicalRoot,
      directory: canonicalRoot,
      segments: [],
      depth: 0,
    }
    return { folder, errors: [] }
  } catch (error) {
    const errors = isMissing(error) ? [] : [scanError(root, root.directory, error)]
    return { folder: undefined, errors }
  }
}

function compareSegments(left: readonly string[], right: readonly string[]): number {
  const [leftHead, ...leftRest] = left
  const [rightHead, ...rightRest] = right
  if (leftHead === undefined || rightHead === undefined) return left.length - right.length
  return leftHead.localeCompare(rightHead) || compareSegments(leftRest, rightRest)
}

/**
 * Root by root, and inside a root in the order of a walk through the sorted folders, which is
 * the order the file limit keeps and the order later same-name files are marked in.
 */
function orderedCandidates(found: readonly Found[], maxFiles: number) {
  const ordered = [...found].sort(
    (left, right) =>
      left.rootIndex - right.rootIndex || compareSegments(left.segments, right.segments),
  )
  const seen = new Set<string>()
  const unique = ordered.filter((candidate) => {
    if (seen.has(candidate.sourcePath)) return false
    seen.add(candidate.sourcePath)
    return true
  })
  return { candidates: unique.slice(0, maxFiles), truncated: unique.length > maxFiles }
}

/** The Agent files below `roots`, bounded by `limits`; nothing is read yet. */
export async function scanRoots(
  roots: readonly ForeignAgentDefinitionRoot[],
  limits: AgentDefinitionDiscoveryLimits,
) {
  const resolved = await mapWithConcurrency(
    roots.map((root, rootIndex) => ({ root, rootIndex })),
    FILE_SYSTEM_CONCURRENCY,
    ({ root, rootIndex }) => rootFolder(root, rootIndex),
  )
  const folders = resolved.flatMap((root) => (root.folder ? [root.folder] : []))
  const scan = await scanLevel(folders, limits, {
    ...EMPTY_SCAN,
    errors: resolved.flatMap((root) => root.errors),
  })
  const { candidates, truncated } = orderedCandidates(scan.found, limits.maxFiles)
  return { candidates, errors: scan.errors, truncated: scan.truncated || truncated }
}
