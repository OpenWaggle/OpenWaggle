import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import type { ActionManifest } from '@shared/types/action-definitions'
import { allInOrder } from '@shared/utils/all-in-order'
import type { ActionPublicationIdentity } from '../../domain/project-action-catalog'
import { isSameDurableDirectoryIdentity } from '../../domain/workspace-generation'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import {
  actionContentRevision,
  readActionConfigSource,
  readActionWorkspaceIdentity,
  serializeActionManifest,
} from './action-manifest-file'
import { isPlatformFailure } from '../../platform/platform-file-errors'

const RECOVERY_DIRECTORY = '.openwaggle/action-recovery'
const RECOVERY_README = `# Project Actions recovery files

Each publication keeps its displaced actions.json inode as previous.json. An editor that already
has that file open can still write to it after publication, so OpenWaggle never deletes these
backups automatically. next.json is the prepared publication and proves an interrupted install
through its file identity. Conflicts retain both drafts in Project Actions settings, with the
recovery directory shown in pending-save details.

After closing external editors and reviewing any pending save, compare previous.json, next.json
and ../actions.json before manually removing old publication directories. These files stay on the
workspace filesystem so capture and exclusive installation cannot cross devices. This directory
ignores its own contents in Git; it is local recovery data, not shared configuration.
`

export const actionPublicationRelativePath = (id: string) =>
  platformPath().join(RECOVERY_DIRECTORY, id)

export const actionPublicationPath = (workspace: string, id: string) =>
  platformPath().join(workspace, actionPublicationRelativePath(id))

/** `operation` on the platform FileSystem, run from this Promise code. */
function onFileSystem<A>(
  operation: (fs: FileSystem.FileSystem) => Effect.Effect<A, PlatformError>,
) {
  return runPlatformEffect(FileSystem.FileSystem.use(operation))
}

/** `effect`, with a failure for one of `tags` read as done: the entry was already there or gone. */
function unless<A>(
  effect: Effect.Effect<A, PlatformError>,
  ...tags: Parameters<typeof isPlatformFailure>[1][]
) {
  return effect.pipe(
    Effect.asVoid,
    Effect.catchIf(
      (error) => isPlatformFailure(error, ...tags),
      () => Effect.void,
    ),
  )
}

const utf8 = new TextEncoder()

export async function actionPublicationCurrent(
  workspace: string,
  publication: ActionPublicationIdentity,
) {
  const current = await readActionWorkspaceIdentity(
    actionPublicationPath(workspace, publication.id),
  )
  return isSameDurableDirectoryIdentity(current, publication)
}

function writeExclusive(path: string, content: string) {
  return onFileSystem((fs) =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fs.open(path, { flag: 'wx' })
        yield* handle.writeAll(utf8.encode(content))
        yield* handle.sync
        return true
      }),
    ).pipe(
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'AlreadyExists'),
        () => Effect.succeed(false),
      ),
    ),
  )
}

export async function createActionPublication(
  workspace: string,
  requireWorkspace: () => Promise<void>,
) {
  for (const directory of ['.openwaggle', RECOVERY_DIRECTORY]) {
    await requireWorkspace()
    const path = platformPath().join(workspace, directory)
    // Do not recreate a missing Workspace or follow a symlinked recovery directory.
    await onFileSystem((fs) => unless(fs.makeDirectory(path), 'AlreadyExists'))
    if (!(await readActionWorkspaceIdentity(path))) {
      throw new Error('Project Actions recovery must use a regular Workspace directory.')
    }
  }
  const recovery = platformPath().join(workspace, RECOVERY_DIRECTORY)
  const identity = await readActionWorkspaceIdentity(recovery)
  if (!identity) throw new Error('The Project Actions recovery directory changed.')
  const requireRecovery = async () => {
    await requireWorkspace()
    const current = await readActionWorkspaceIdentity(recovery)
    if (JSON.stringify(current) !== JSON.stringify(identity)) {
      throw new Error('The Project Actions recovery directory changed.')
    }
  }
  await requireRecovery()
  await writeExclusive(platformPath().join(recovery, '.gitignore'), '*\n')
  if ((await readActionConfigSource(workspace, `${RECOVERY_DIRECTORY}/.gitignore`)) !== '*\n') {
    throw new Error(
      'The Project Actions recovery .gitignore was edited. It has been left unchanged.',
    )
  }
  await requireRecovery()
  await writeExclusive(platformPath().join(recovery, 'README.md'), RECOVERY_README)
  const id = globalThis.crypto.randomUUID()
  const path = actionPublicationPath(workspace, id)
  await requireRecovery()
  await onFileSystem((fs) => fs.makeDirectory(path))
  const publicationIdentity = await readActionWorkspaceIdentity(path)
  if (!publicationIdentity) throw new Error('The Project Actions recovery directory changed.')
  return { id, ...publicationIdentity }
}

/** False retains the journal and both drafts; no competing target is ever replaced or removed. */
export async function writeActionManifest(
  workspace: string,
  expectedRevision: string,
  manifest: ActionManifest,
  publication: ActionPublicationIdentity,
  requireWorkspace: () => Promise<void>,
) {
  const directory = actionPublicationPath(workspace, publication.id)
  const requirePublication = async () => {
    await requireWorkspace()
    if (!(await actionPublicationCurrent(workspace, publication))) {
      throw new Error('The Project Actions recovery directory changed. Your drafts have been kept.')
    }
  }
  const path = platformPath()
  const target = path.join(workspace, '.openwaggle/actions.json')
  const previous = path.join(directory, 'previous.json')
  const next = path.join(directory, 'next.json')
  const targetSource = '.openwaggle/actions.json'
  const previousSource = `${RECOVERY_DIRECTORY}/${publication.id}/previous.json`
  const nextSource = `${RECOVERY_DIRECTORY}/${publication.id}/next.json`
  const read = (source: string) => readActionConfigSource(workspace, source)
  const content = serializeActionManifest(manifest)
  const installed = async () => {
    const [targetFile, prepared] = await allInOrder([
      onFileSystem((fs) =>
        fs.lstat(target).pipe(
          Effect.catchIf(
            (error) => isPlatformFailure(error, 'NotFound'),
            () => Effect.succeed(null),
          ),
        ),
      ),
      onFileSystem((fs) => fs.lstat(next)),
    ])
    return (
      targetFile?.type === 'File' &&
      targetFile.dev === prepared.dev &&
      Option.getOrNull(targetFile.ino) === Option.getOrNull(prepared.ino) &&
      (await read(targetSource)) === content
    )
  }
  await requirePublication()
  if ((await read(nextSource)) === null) {
    const staging = path.join(directory, `${globalThis.crypto.randomUUID()}.staging`)
    if (!(await writeExclusive(staging, content))) {
      throw new Error('The Project Actions publication staging file already exists.')
    }
    try {
      await requirePublication()
      // This also proves hard links work before moving the current manifest aside.
      await onFileSystem((fs) => unless(fs.link(staging, next), 'AlreadyExists'))
    } finally {
      await onFileSystem((fs) => fs.remove(staging))
    }
  }
  if ((await read(nextSource)) !== content) return false
  if (await installed()) {
    return actionContentRevision(await read(previousSource)) === expectedRevision
  }

  // Moving the target captures the latest inode atomically, including an editor's atomic save.
  if ((await read(previousSource)) === null) {
    if (actionContentRevision(await read(targetSource)) !== expectedRevision) return false
    await requirePublication()
    await onFileSystem((fs) => unless(fs.rename(target, previous), 'NotFound'))
  }
  if (actionContentRevision(await read(previousSource)) !== expectedRevision) {
    await requirePublication()
    // Restore a captured external edit only into an empty pathname. Keep the backup either way.
    await onFileSystem((fs) => unless(fs.link(previous, target), 'AlreadyExists', 'NotFound'))
    return false
  }
  await requirePublication()
  await onFileSystem((fs) => unless(fs.link(next, target), 'AlreadyExists'))
  await requirePublication()
  // Equal bytes on another inode are an external save, never proof that our install completed.
  return (
    (await installed()) && actionContentRevision(await read(previousSource)) === expectedRevision
  )
}
