import type { GitBranchInfo } from '@shared/types/git'
import { parseConfiguredRemoteNames, resolveRemoteBranchLocalName } from './remote-branch-name'
import { isGitRepository, runGit } from './shared'

const PARSE_INT_RADIX = 10
const CONVENTIONAL_DEFAULT_BRANCHES = ['main', 'master'] as const

interface ParsedBranchRef {
  readonly branch: GitBranchInfo
  readonly tipCommittedAt: number
  readonly symrefTarget: string
}

function parseTrackCounts(track: string) {
  const aheadMatch = /ahead (\d+)/.exec(track)
  const behindMatch = /behind (\d+)/.exec(track)
  return {
    ahead: aheadMatch ? Number.parseInt(aheadMatch[1] ?? '0', PARSE_INT_RADIX) || 0 : 0,
    behind: behindMatch ? Number.parseInt(behindMatch[1] ?? '0', PARSE_INT_RADIX) || 0 : 0,
  }
}

function parseTipCommittedAt(timestamp: string, refLabel: string, allowEmpty: boolean) {
  const parsed = Number.parseInt(timestamp, PARSE_INT_RADIX)
  if (Number.isFinite(parsed)) return parsed
  if (allowEmpty) return 0
  throw new Error(`Git returned an invalid commit timestamp for ${refLabel}.`)
}

function parseBranchRefLine(line: string, remoteNames: readonly string[]) {
  const [
    fullName = '',
    shortName = '',
    upstream = '',
    headMark = '',
    track = '',
    timestamp = '',
    symrefTarget = '',
    worktreePath = '',
  ] = line.split('\t')
  const { ahead, behind } = parseTrackCounts(track)
  const isRemote = fullName.startsWith('refs/remotes/')
  // Real Git shortens `refs/remotes/<remote>/HEAD` to bare `<remote>`, so detect it via fullName.
  const tipCommittedAt = parseTipCommittedAt(
    timestamp,
    shortName || fullName,
    isRemote && fullName.endsWith('/HEAD'),
  )

  const localName = isRemote
    ? (resolveRemoteBranchLocalName(shortName, remoteNames) ?? shortName)
    : shortName
  const trimmedWorktreePath = worktreePath.trim()
  return {
    branch: {
      fullName,
      name: shortName,
      localName,
      isRemote,
      isCurrent: headMark.trim() === '*',
      isDefault: false,
      ...(trimmedWorktreePath ? { worktreePath: trimmedWorktreePath } : {}),
      upstream: upstream || null,
      ahead,
      behind,
    },
    tipCommittedAt,
    symrefTarget: symrefTarget.trim(),
  }
}

function resolvePrimaryRemoteName(remoteNames: readonly string[]) {
  if (remoteNames.includes('origin')) return 'origin'
  return remoteNames[0] ?? null
}

/**
 * Resolves the repository's default branch name offline from the already-fetched refs:
 * 1. `<primaryRemote>/HEAD` symref target (authoritative when cloned with a remote),
 * 2. conventional local `main` then `master` when no remote HEAD symref is present.
 */
function resolveDefaultBranchName(
  entries: readonly ParsedBranchRef[],
  primaryRemote: string | null,
) {
  if (primaryRemote !== null) {
    const headFullName = `refs/remotes/${primaryRemote}/HEAD`
    const headEntry = entries.find(
      (entry) => entry.branch.isRemote && entry.branch.fullName === headFullName,
    )
    if (headEntry?.symrefTarget) {
      const fullPrefix = `refs/remotes/${primaryRemote}/`
      const shortPrefix = `${primaryRemote}/`
      const target = headEntry.symrefTarget.startsWith(fullPrefix)
        ? headEntry.symrefTarget.slice(fullPrefix.length)
        : headEntry.symrefTarget.startsWith(shortPrefix)
          ? headEntry.symrefTarget.slice(shortPrefix.length)
          : headEntry.symrefTarget
      const targetExists = entries.some(
        (entry) =>
          (!entry.branch.isRemote && entry.branch.name === target) ||
          (entry.branch.isRemote && entry.branch.fullName === `${fullPrefix}${target}`),
      )
      if (targetExists) return target
    }
  }
  const localNames = new Set(
    entries.filter((entry) => !entry.branch.isRemote).map((entry) => entry.branch.name),
  )
  for (const candidate of CONVENTIONAL_DEFAULT_BRANCHES) {
    if (localNames.has(candidate)) return candidate
  }
  return null
}

function applyDefaultBranchFlag(
  entries: readonly ParsedBranchRef[],
  defaultBranchName: string | null,
  primaryRemote: string | null,
) {
  if (defaultBranchName === null) return entries
  const hasLocalDefault = entries.some(
    (entry) => !entry.branch.isRemote && entry.branch.name === defaultBranchName,
  )
  const remoteDefaultFullName = primaryRemote
    ? `refs/remotes/${primaryRemote}/${defaultBranchName}`
    : null
  return entries.map((entry) => {
    const isDefault = hasLocalDefault
      ? !entry.branch.isRemote && entry.branch.name === defaultBranchName
      : entry.branch.isRemote && entry.branch.fullName === remoteDefaultFullName
    return isDefault ? { ...entry, branch: { ...entry.branch, isDefault: true } } : entry
  })
}

function sortBranchRefs(left: ParsedBranchRef, right: ParsedBranchRef) {
  if (left.branch.isRemote !== right.branch.isRemote) {
    return left.branch.isRemote ? 1 : -1
  }

  const leftIsDefault = left.branch.isDefault === true
  const rightIsDefault = right.branch.isDefault === true
  if (leftIsDefault !== rightIsDefault) {
    return leftIsDefault ? -1 : 1
  }

  const newestFirst = right.tipCommittedAt - left.tipCommittedAt
  if (newestFirst !== 0) {
    return newestFirst
  }

  return left.branch.name.localeCompare(right.branch.name)
}

export async function listGitBranches(projectPath: string) {
  if (!(await isGitRepository(projectPath))) {
    throw new Error('Selected folder is not a Git repository.')
  }

  const [currentResult, refsResult, remotesResult] = await Promise.all([
    runGit(projectPath, ['rev-parse', '--abbrev-ref', 'HEAD']),
    runGit(projectPath, [
      'for-each-ref',
      '--format=%(refname)%09%(refname:short)%09%(upstream:short)%09%(HEAD)%09%(upstream:track)%09%(committerdate:unix)%09%(symref)%09%(worktreepath)',
      'refs/heads',
      'refs/remotes',
    ]),
    runGit(projectPath, ['remote']),
  ])
  const currentBranchRaw = currentResult.code === 0 ? currentResult.stdout.trim() : ''
  const currentBranch = currentBranchRaw && currentBranchRaw !== 'HEAD' ? currentBranchRaw : null
  if (refsResult.code !== 0) {
    throw new Error(refsResult.stderr.trim() || 'Failed to load Git branches.')
  }
  const remoteNames =
    remotesResult.code === 0 ? parseConfiguredRemoteNames(remotesResult.stdout) : []
  const primaryRemote = resolvePrimaryRemoteName(remoteNames)

  const parsedEntries = refsResult.stdout
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => parseBranchRefLine(line, remoteNames))

  const defaultBranchName = resolveDefaultBranchName(parsedEntries, primaryRemote)
  const visibleEntries = parsedEntries.filter(
    (entry) => !(entry.branch.isRemote && entry.branch.fullName.endsWith('/HEAD')),
  )

  return {
    currentBranch,
    branches: [...applyDefaultBranchFlag(visibleEntries, defaultBranchName, primaryRemote)]
      .sort(sortBranchRefs)
      .map((entry) => entry.branch),
  }
}

/** Branch names as consumed by collision-free feature-ref planning. */
export async function listGitBranchNames(projectPath: string) {
  const list = await listGitBranches(projectPath)
  return list.branches.map((branch) => branch.localName)
}
