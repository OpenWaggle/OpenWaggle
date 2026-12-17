/**
 * Where things are in the user's vault for the Vault provider (#622 decision 24), as paths
 * relative to the vault's root with `/` between names. The agent writes its own pages in the agent
 * folder (`OpenWaggle/` by default); each project's notes live in `<agent folder>/Projects/<project
 * name>/` unless the user chose a folder for it (stage 7). The rules here are pure: what a walk of
 * the vault never enters, which pages a set of notes holds, and which of those are the agent's.
 *
 * Names are compared without letter case, as the file systems of macOS and Windows compare them.
 */
import type { MemoryVaultSettings } from '@shared/types/memory'
import type { NoteScope } from '../../domain/memory/note'
import { platformPath } from '../../platform/platform-services'
import { pageFileStem } from './vault-page-names'

/** Obsidian's own settings and its trash: never read (decision 24). */
const ALWAYS_LEFT_OUT = ['.obsidian', '.trash']
const PROJECTS_FOLDER = 'Projects'

export interface VaultLayout {
  readonly agentFolder: string
  /** The folder of each project's notes by project path, chosen or default once asked for. */
  readonly projectFolderOf: (projectPath: string) => string
  /** Every project folder the layout knows: the default parent and each chosen one. */
  readonly projectFolders: readonly string[]
  /** Folders the user left out, which the walk never enters. */
  readonly excludedFolders: readonly string[]
}

function folded(path: string) {
  return path.toLowerCase()
}

/** Whether `path` is `folder` or lies inside it. */
export function isWithin(path: string, folder: string) {
  const inner = folded(path)
  const outer = folded(folder)
  return inner === outer || inner.startsWith(`${outer}/`)
}

function overlaps(left: string, right: string) {
  return isWithin(left, right) || isWithin(right, left)
}

/**
 * The layout the settings describe. A left-out folder that holds the agent's folder, or lies in
 * it, is ignored: the agent always reads the pages it writes.
 */
export function vaultLayout(settings: MemoryVaultSettings) {
  const { agentFolder } = settings
  const projectsRoot = `${agentFolder}/${PROJECTS_FOLDER}`
  const chosen = new Map(Object.entries(settings.projects))
  const layout: VaultLayout = {
    agentFolder,
    projectFolderOf: (projectPath) =>
      chosen.get(projectPath) ??
      `${projectsRoot}/${pageFileStem(platformPath().basename(projectPath)) || 'Project'}`,
    projectFolders: [projectsRoot, ...chosen.values()],
    excludedFolders: settings.excludedFolders.filter((folder) => !overlaps(folder, agentFolder)),
  }
  return layout
}

/** Whether the walk leaves this folder out: hidden ones, Obsidian's own, and the user's choices. */
export function isFolderLeftOut(layout: VaultLayout, folder: string) {
  const name = folder.slice(folder.lastIndexOf('/') + 1)
  if (name.startsWith('.') || ALWAYS_LEFT_OUT.includes(name)) return true
  return layout.excludedFolders.some((excluded) => isWithin(folder, excluded))
}

/**
 * Whether one set of notes holds the page at `path`. A project's set is its folder. Personal notes
 * are the rest of the vault, without any project's folder, so a Chat never searches project notes
 * and a project searches only its own (decision 24).
 */
export function scopeHolds(layout: VaultLayout, scope: NoteScope, path: string) {
  if (scope.kind === 'project') return isWithin(path, layout.projectFolderOf(scope.projectPath))
  return !layout.projectFolders.some((folder) => isWithin(path, folder))
}

/** The folder a set's new agent pages go in. */
export function agentFolderOf(layout: VaultLayout, scope: NoteScope) {
  return scope.kind === 'project' ? layout.projectFolderOf(scope.projectPath) : layout.agentFolder
}

/** Whether a page at `path` with the agent's mark is one of the agent's pages in this set. */
export function agentHolds(layout: VaultLayout, scope: NoteScope, path: string) {
  return scopeHolds(layout, scope, path) && isWithin(path, agentFolderOf(layout, scope))
}

/** The folder parts that `scopeHolds` uses, for a query that filters by path. */
export function scopeFolders(layout: VaultLayout, scope: NoteScope) {
  return scope.kind === 'project'
    ? { within: layout.projectFolderOf(scope.projectPath), outside: [] }
    : { within: null, outside: layout.projectFolders }
}
