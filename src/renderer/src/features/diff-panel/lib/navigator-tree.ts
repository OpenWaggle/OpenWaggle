import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'
import { isGitlinkSection } from '@shared/utils/git-patch-paths'

export type FileChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export interface FileChangeStats {
  readonly status: FileChangeStatus
  readonly additions: number
  readonly deletions: number
}

/** A node in the Changed-file navigator. Ids are repo-relative paths. */
export interface NavigatorNode {
  readonly path: string
  readonly name: string
  readonly isFile: boolean
  readonly stats?: FileChangeStats
  /** Why the file is listed without content. */
  readonly omitted?: GitDiffOmission
  /**
   * What changed in a file whose mode alone changed, or "Submodule" for a submodule's change: its
   * commit moved, or its checkout only holds edits, a section with no mode line
   * (`isSubmoduleChange`). Said where a binary file says "Binary".
   */
  readonly changeNote?: string
}

export interface NavigatorTree {
  readonly nodes: ReadonlyMap<string, NavigatorNode>
  readonly childrenByPath: ReadonlyMap<string, readonly string[]>
  readonly rootId: string
}

export const NAVIGATOR_ROOT_ID = ''

/**
 * Git reports add/delete through the patch's mode header rather than a status
 * field, so derive the status from the patch we already have. A row with both
 * a deleted and a new file mode is a type change kept as its two sections (a
 * binary side has no lines to write as one modification), so it is modified.
 * A rename, pure or with edits, is renamed, as its card's "old → new" says. Pierre's card reads a
 * copy as a rename too, so the navigator does; no diff the panel reads asks Git for copies.
 */
function changeStatus(diff: string) {
  const added = diff.includes('\nnew file mode ')
  const deleted = diff.includes('\ndeleted file mode ')
  if (added && deleted) return 'modified'
  if (added) return 'added'
  if (deleted) return 'deleted'
  if (diff.includes('\nrename from ') || diff.includes('\ncopy from ')) return 'renamed'
  return 'modified'
}

/*
 * A patch's lines start and end only at LF, as Git ends them: a multiline ^ and $ also match at a
 * CR, U+2028 and U+2029, which a file's name may hold.
 */
const HUNK_LINE = /(?<=^|\n)@@ /u
const OLD_MODE_LINE = /(?<=^|\n)old mode (\d+)(?=\n|$)/u
const NEW_MODE_LINE = /(?<=^|\n)new mode (\d+)(?=\n|$)/u

/**
 * What a change of file mode alone says: "Mode 100644 → 100755" from the patch's mode lines, or
 * "Mode changed" without them. Null for any other file, which its lines or its note describe.
 */
export function modeOnlyChangeNote(file: GitFileDiff) {
  if (file.omitted !== undefined || HUNK_LINE.test(file.diff)) return null
  const from = OLD_MODE_LINE.exec(file.diff)?.[1]
  const to = NEW_MODE_LINE.exec(file.diff)?.[1]
  if (from === undefined && to === undefined) return null
  return from === undefined || to === undefined ? 'Mode changed' : `Mode ${from} → ${to}`
}

/**
 * A change of a submodule (a gitlink): its commit moved, or its checkout holds edits
 * (`isGitlinkSection`). Its "Subproject commit" lines are no lines of a file, so it has no line
 * counts.
 */
export function isSubmoduleChange(file: GitFileDiff) {
  return file.omitted === undefined && isGitlinkSection(file.diff)
}

/** What a file without lines to show says instead, where a binary file says "Binary". */
export function fileChangeNote(file: GitFileDiff) {
  return isSubmoduleChange(file) ? 'Submodule' : modeOnlyChangeNote(file)
}

export function fileChangeStats(file: GitFileDiff) {
  const submodule = isSubmoduleChange(file)
  return {
    status: changeStatus(file.diff),
    additions: submodule ? 0 : file.additions,
    deletions: submodule ? 0 : file.deletions,
  } satisfies FileChangeStats
}

/**
 * Build the navigator's directory tree from flat file paths.
 *
 * Kept pure and separate from the component so the grouping is testable without
 * a tree library, and so swapping the rendering layer cannot change the shape.
 */
export function buildNavigatorTree(files: readonly GitFileDiff[]) {
  const nodes = new Map<string, NavigatorNode>()
  const children = new Map<string, string[]>()

  const addChild = (parent: string, child: string) => {
    const existing = children.get(parent)
    if (existing === undefined) {
      children.set(parent, [child])
      return
    }
    if (!existing.includes(child)) existing.push(child)
  }

  /*
   * A path can be a file and a folder at once: a tracked file replaced by a folder of untracked
   * files lists `a.txt` deleted and `a.txt/x` added. The folder then gets its own id, `a.txt/`, or
   * its children would hang under the file node, whose children are never rendered.
   */
  const filePaths = new Set(files.map((file) => file.path))
  const folderId = (folderPath: string) =>
    filePaths.has(folderPath) ? `${folderPath}/` : folderPath

  for (const file of files) {
    const parts = file.path.split('/').filter((part) => part !== '')
    let parent = NAVIGATOR_ROOT_ID

    for (const [index, part] of parts.entries()) {
      const isFile = index === parts.length - 1
      // A file keeps its own path, so opening it finds its diff: a nested repository's is `vendor/`.
      const path = isFile ? file.path : folderId(parts.slice(0, index + 1).join('/'))

      if (!nodes.has(path)) {
        const changeNote = isFile ? fileChangeNote(file) : null
        nodes.set(path, {
          path,
          name: part,
          isFile,
          ...(isFile ? { stats: fileChangeStats(file) } : {}),
          ...(isFile && file.omitted !== undefined ? { omitted: file.omitted } : {}),
          ...(changeNote === null ? {} : { changeNote }),
        })
      }
      addChild(parent, path)
      parent = path
    }
  }

  // Directories before files, then alphabetical — stable and predictable.
  for (const list of children.values()) {
    list.sort((a, b) => {
      const aFile = nodes.get(a)?.isFile === true
      const bFile = nodes.get(b)?.isFile === true
      if (aFile !== bFile) return aFile ? 1 : -1
      return a.localeCompare(b)
    })
  }

  const tree: NavigatorTree = { nodes, childrenByPath: children, rootId: NAVIGATOR_ROOT_ID }
  return tree
}
