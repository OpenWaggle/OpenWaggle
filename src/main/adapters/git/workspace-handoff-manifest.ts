import { parseJsonUnknown, safeDecodeUnknown, Schema, type SchemaType } from '@shared/schema'
import { requiredGit } from './workspace-handoff-git'

/*
 * What a handoff snapshot records about the submodules checked out in its checkout. It is the
 * body of the snapshot commit's message, so it is written with the snapshot and released with it,
 * and a deferred apply finds it from the snapshot ref alone.
 */

const submoduleSeedSchema = Schema.Struct({
  /** The ref that keeps the submodule's own snapshot alive, in the submodule's repository. */
  ref: Schema.String,
  /** The snapshot commit that ref was created at. */
  commit: Schema.String,
})

const submoduleEntrySchema = Schema.Struct({
  /** The submodule's path in the project, as its tree names it. */
  path: Schema.String,
  /** The submodule's own Git directory in the captured checkout. */
  gitDir: Schema.String,
  /** Its name under the checkout's `modules`, or null when its repository is not kept there. */
  moduleName: Schema.NullOr(Schema.String),
  /** Whether its repository is a `.git` folder inside its own folder. */
  embedded: Schema.Boolean,
  /** The commit it was checked out at. */
  head: Schema.String,
  /** The branch its HEAD was on, or null when detached. */
  headRef: Schema.NullOr(Schema.String),
  /** The URL of its `origin` remote, for a submodule the handoff carries. */
  originUrl: Schema.NullOr(Schema.String),
  /** Its own snapshot when the handoff carries it: it moved, is new, or has edits inside. */
  seed: Schema.NullOr(submoduleSeedSchema),
})

const manifestSchema = Schema.Struct({
  /** The folder of the captured checkout, as its Workspace names it. Absent before it was kept. */
  checkout: Schema.optionalKey(Schema.String),
  submodules: Schema.Array(submoduleEntrySchema),
  /**
   * The folders of the checkout that held nothing and that the handoff about to be applied into
   * it writes into, from its top. Only the snapshot of a handoff's target has them.
   */
  emptyFolders: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * By submodule, the names of the LFS objects the handoff about to be applied copies into the
   * repository the checkout has of it. Only the snapshot of a handoff's target has them.
   */
  lfsObjects: Schema.optionalKey(
    Schema.Array(Schema.Struct({ submodule: Schema.String, objects: Schema.Array(Schema.String) })),
  ),
})

export type SubmoduleEntry = SchemaType<typeof submoduleEntrySchema>
/** An entry the handoff carries: it has a snapshot of its own. */
export type CarriedSubmodule = SubmoduleEntry & {
  readonly seed: NonNullable<SubmoduleEntry['seed']>
}

export function isCarried(entry: SubmoduleEntry): entry is CarriedSubmodule {
  return entry.seed !== null
}

/** A snapshot commit's message: its subject, then the manifest. */
export function snapshotMessage(
  subject: string,
  manifest: {
    readonly checkout: string
    readonly submodules: readonly SubmoduleEntry[]
    readonly emptyFolders: readonly string[]
    readonly lfsObjects: SchemaType<typeof manifestSchema>['lfsObjects']
  },
) {
  const { lfsObjects, ...always } = manifest
  const written = lfsObjects?.length ? { ...always, lfsObjects } : always
  return `${subject}\n\n${JSON.stringify(written)}`
}

function decodeManifest(body: string) {
  try {
    return safeDecodeUnknown(manifestSchema, parseJsonUnknown(body))
  } catch {
    return { success: false } as const
  }
}

/** The manifest of a snapshot commit; null for a snapshot taken before it had one. */
async function readManifest(projectPath: string, snapshot: string) {
  const commit = await requiredGit(
    projectPath,
    ['cat-file', 'commit', `${snapshot}^{commit}`],
    'Reading handoff snapshot',
  )
  // A commit is its headers, a blank line, then its message: subject, blank line, body.
  const message = commit.slice(commit.indexOf('\n\n') + '\n\n'.length)
  const bodyStart = message.indexOf('\n\n')
  if (bodyStart < 0) return null
  const decoded = decodeManifest(message.slice(bodyStart))
  if (!decoded.success) {
    throw new Error(
      `Handoff snapshot ${snapshot} records its submodules in a form that cannot be read.`,
    )
  }
  return decoded.data
}

/** The submodules a snapshot commit records; none for a snapshot taken before they were. */
export async function readSnapshotSubmodules(projectPath: string, snapshot: string) {
  return (await readManifest(projectPath, snapshot))?.submodules ?? []
}

/** The folder of the checkout a snapshot was taken of, for a sentence; null when it is not known. */
export async function readSnapshotCheckout(projectPath: string, snapshot: string) {
  const manifest = await readManifest(projectPath, snapshot).catch(() => null)
  return manifest?.checkout ?? null
}

/** The empty folders a target's snapshot records for its rollback; none when it records none. */
export async function readSnapshotEmptyFolders(projectPath: string, snapshot: string) {
  return (await readManifest(projectPath, snapshot))?.emptyFolders ?? []
}

/** The LFS objects a target's snapshot records for its rollback, by submodule; none when none. */
export async function readSnapshotLfsObjects(projectPath: string, snapshot: string) {
  return (await readManifest(projectPath, snapshot))?.lfsObjects ?? []
}
