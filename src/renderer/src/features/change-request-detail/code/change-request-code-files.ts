import { match } from '@openwaggle/ts-match'
import type { SourceControlProviderId } from '@shared/types/change-request'
import type {
  ChangeRequestDiffFile,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import type { GitFileDiff } from '@shared/types/git'

/*
 * A change request's files as the Changes panel's file tree and diff view read them. A host's patch
 * is the hunks only (GitHub's is), so the `diff --git` header with its new, deleted, rename or copy
 * lines is written here from the file's change.
 */

/**
 * Why a read patch shows no lines, or shows some of them. GitHub leaves the patch out (empty,
 * truncated) of a binary file, a rename without edits and a file too large to show; the line counts
 * tell them apart. A file of no lines (an empty file added) has an empty patch the host did not
 * withhold.
 */
export type PatchWithholding = 'none' | 'partial' | 'binary' | 'too-large' | 'pure-rename' | 'empty'

export function patchWithholding(file: ChangeRequestDiffFile, patch: ChangeRequestFilePatch) {
  const withholding: PatchWithholding = match({
    empty: patch.patch.length === 0,
    truncated: patch.truncated,
  })
    .with({ empty: false, truncated: false }, () => 'none' as const)
    .with({ empty: false, truncated: true }, () => 'partial' as const)
    .with({ empty: true, truncated: false }, () => 'empty' as const)
    .otherwise(() => {
      if (file.additions + file.deletions > 0) return 'too-large'
      return file.change === 'renamed' || file.change === 'copied' ? 'pure-rename' : 'binary'
    })
  return withholding
}

function headerLines(file: ChangeRequestDiffFile) {
  const from = file.previousPath ?? file.path
  const lines = [`diff --git a/${from} b/${file.path}`]
  if (file.change === 'added') lines.push('new file mode 100644')
  if (file.change === 'deleted') lines.push('deleted file mode 100644')
  if (file.change === 'renamed') lines.push(`rename from ${from}`, `rename to ${file.path}`)
  if (file.change === 'copied') lines.push(`copy from ${from}`, `copy to ${file.path}`)
  return lines
}

/** The `---` and `+++` lines that come before the hunks; `/dev/null` names a missing side. */
function sideLines(file: ChangeRequestDiffFile) {
  const from = file.previousPath ?? file.path
  return [
    file.change === 'added' ? '--- /dev/null' : `--- a/${from}`,
    file.change === 'deleted' ? '+++ /dev/null' : `+++ b/${file.path}`,
  ]
}

/**
 * The file as a Git patch: its header alone until its patch is read, then with the hunks. A file the
 * host withheld as binary or too large is marked `omitted`, so the tree says why it has no lines.
 */
export function toGitFileDiff(file: ChangeRequestDiffFile, patch: ChangeRequestFilePatch | null) {
  const withholding = patch === null ? 'none' : patchWithholding(file, patch)
  const hunks = patch === null || patch.patch.length === 0 ? [] : [...sideLines(file), patch.patch]
  const diff = [...headerLines(file), ...hunks].join('\n')
  const omitted = match(withholding)
    .with('binary', () => 'binary' as const)
    .with('too-large', () => 'too-large' as const)
    .otherwise(() => undefined)
  const gitFile: GitFileDiff = {
    path: file.path,
    diff: diff.endsWith('\n') ? diff : `${diff}\n`,
    additions: file.additions,
    deletions: file.deletions,
    ...(omitted === undefined ? {} : { omitted }),
  }
  return gitFile
}

/** Files whose path, or path before a rename, holds the filter's text, in any case. */
export function filterFiles(files: readonly ChangeRequestDiffFile[], filter: string) {
  const needle = filter.trim().toLocaleLowerCase()
  if (needle.length === 0) return files
  return files.filter(
    (file) =>
      file.path.toLocaleLowerCase().includes(needle) ||
      (file.previousPath?.toLocaleLowerCase().includes(needle) ?? false),
  )
}

function compareTreePaths(left: string, right: string) {
  const a = left.split('/')
  const b = right.split('/')
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const partA = a[index] ?? ''
    const partB = b[index] ?? ''
    if (partA === partB) continue
    // A folder comes before a file at the same level, as the file tree lists them.
    const aFile = index === a.length - 1
    const bFile = index === b.length - 1
    if (aFile !== bFile) return aFile ? 1 : -1
    return partA.localeCompare(partB)
  }
  return a.length - b.length
}

/** The files in the order the file tree lists them: folders first, then by name. */
export function treeOrder(files: readonly ChangeRequestDiffFile[]) {
  return [...files].sort((left, right) => compareTreePaths(left.path, right.path))
}

const HEX_RADIX = 16
const HEX_DIGITS_PER_BYTE = 2

async function hexDigest(algorithm: 'SHA-256' | 'SHA-1', text: string) {
  const digest = await crypto.subtle.digest(algorithm, new TextEncoder().encode(text))
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(HEX_RADIX).padStart(HEX_DIGITS_PER_BYTE, '0'))
    .join('')
}

/** TanStack Source's changed files: the page `src pr diff --web` opens. */
const TANSTACK_SOURCE_FILES = '?tab=files'

/**
 * The file in the request's diff on its host: GitHub anchors a file by the SHA-256 of its path,
 * GitLab by the SHA-1. TanStack Source has no anchor OpenWaggle knows, so its changed files open.
 * Another host opens the request.
 */
export async function hostFileUrl(
  provider: SourceControlProviderId | null,
  url: string,
  path: string,
) {
  const base = url.replace(/\/+$/u, '')
  if (provider === 'github') return `${base}/files#diff-${await hexDigest('SHA-256', path)}`
  if (provider === 'gitlab') return `${base}/diffs#${await hexDigest('SHA-1', path)}`
  return hostFilesUrl(provider, url)
}

/**
 * The request's whole file list on its host: GitHub's Files changed, GitLab's Changes, TanStack
 * Source's Files tab. Another host opens the request.
 */
export function hostFilesUrl(provider: SourceControlProviderId | null, url: string) {
  const base = url.replace(/\/+$/u, '')
  if (provider === 'github') return `${base}/files`
  if (provider === 'gitlab') return `${base}/diffs`
  if (provider === 'tanstack-source') return `${base}${TANSTACK_SOURCE_FILES}`
  return url
}
