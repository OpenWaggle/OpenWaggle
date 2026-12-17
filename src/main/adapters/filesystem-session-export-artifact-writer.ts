import type { SessionExportManifest } from '@shared/types/session-export'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import {
  type SessionExportArtifactSink,
  SessionExportArtifactWriter,
} from '../ports/session-export-artifact-writer'
import type { SessionExportOperationRecord } from '../ports/session-export-operation-repository'
import {
  assertOperationPathScope,
  copyAuthorizedResource,
  copyFileHandles,
  digestFileHandle,
  installExportArtifact,
  normalizeResourcePath,
  openNewExportArtifact,
  openUnlinkedScopedExportFile,
  pathExists,
  sessionExportArtifactError,
  verifyInstalledExportArtifact,
} from './filesystem-session-export-artifact-support'
import {
  discardOperationArtifacts,
  prepareExportWorkingPaths,
  removeInOperationScope,
} from './filesystem-session-export-working-paths'
import { serializeExportManifest, serializeExportRecords } from './session-export-artifact-format'
import type { ExclusiveFileHandle } from './protected-files/exclusive-files'
import {
  finalizeSessionExportBundle,
  type SessionExportBundleSource,
  writeAt,
} from './session-export-bundle'
import { platformPath } from '../platform/platform-services'
import { withFileSystem } from '../platform/platform-file-errors'

const textEncoder = new TextEncoder()

class FilesystemSessionExportArtifactSink implements SessionExportArtifactSink {
  private closed = false
  private exportManifest: SessionExportManifest | null = null
  private prepared: {
    readonly receipt: { readonly sha256: string; readonly sizeBytes: number }
    readonly expectedArtifact: { readonly dev: number | bigint; readonly ino: number | bigint }
  } | null = null

  private readonly operation: SessionExportOperationRecord
  private readonly transcriptHandle: ExclusiveFileHandle
  private readonly stagingPath: string | null
  private readonly bundleHandle: ExclusiveFileHandle | null
  private readonly resourceSpoolHandle: ExclusiveFileHandle | null
  private readonly bundleSources: SessionExportBundleSource[]

  constructor(
    operation: SessionExportOperationRecord,
    transcriptHandle: ExclusiveFileHandle,
    stagingPath: string | null,
    bundleHandle: ExclusiveFileHandle | null,
    resourceSpoolHandle: ExclusiveFileHandle | null,
    bundleSources: SessionExportBundleSource[],
  ) {
    this.operation = operation
    this.transcriptHandle = transcriptHandle
    this.stagingPath = stagingPath
    this.bundleHandle = bundleHandle
    this.resourceSpoolHandle = resourceSpoolHandle
    this.bundleSources = bundleSources
  }

  private resourceSpoolOffset = 0
  private transcriptOffset = 0
  private readonly bundleResourcePaths = new Set<string>()

  private async closeHandles() {
    const handles = [this.bundleHandle, this.transcriptHandle, this.resourceSpoolHandle]
    await Promise.all(
      handles.map(async (handle) => {
        await handle?.close().catch(() => undefined)
      }),
    )
  }

  private writeText(text: string) {
    return Effect.tryPromise({
      try: async () => {
        if (this.closed) throw new Error('Export artifact is already closed.')
        const bytes = textEncoder.encode(text)
        this.transcriptOffset = await writeAt(this.transcriptHandle, bytes, this.transcriptOffset)
        return bytes.byteLength
      },
      catch: (cause) => sessionExportArtifactError('write-export-artifact', cause),
    })
  }

  writeManifest = (manifest: Parameters<SessionExportArtifactSink['writeManifest']>[0]) => {
    this.exportManifest = manifest
    return this.writeText(
      serializeExportManifest(
        this.operation.format === 'bundle' ? 'jsonl' : this.operation.format,
        manifest,
      ),
    )
  }

  writeRecords = (records: Parameters<SessionExportArtifactSink['writeRecords']>[0]) =>
    this.writeText(
      serializeExportRecords(
        this.operation.format === 'bundle' ? 'jsonl' : this.operation.format,
        records,
      ),
    )

  writeResource = (input: Parameters<SessionExportArtifactSink['writeResource']>[0]) =>
    Effect.tryPromise({
      try: async (signal) => {
        try {
          if (!this.stagingPath || !this.resourceSpoolHandle) {
            throw new Error('Resources require the bundle export format.')
          }
          const resourcePath = `resources/${normalizeResourcePath(input.path)}`
          if (this.bundleResourcePaths.has(resourcePath)) {
            throw new Error(`Duplicate export resource path: ${resourcePath}`)
          }
          this.bundleResourcePaths.add(resourcePath)
          try {
            const offset = this.resourceSpoolOffset
            const size = await copyAuthorizedResource(
              input.sourceHandle,
              this.resourceSpoolHandle,
              {
                expectedSize: input.expectedSize,
                expectedIdentity: input.expectedIdentity,
                destinationOffset: offset,
                signal,
              },
            )
            this.resourceSpoolOffset += size
            this.bundleSources.push({
              path: resourcePath,
              handle: this.resourceSpoolHandle,
              offset,
              size,
            })
            return size
          } catch (error) {
            this.bundleResourcePaths.delete(resourcePath)
            throw error
          }
        } finally {
          await input.sourceHandle.close().catch(() => undefined)
        }
      },
      catch: (cause) => sessionExportArtifactError('write-export-resource', cause),
    })

  private async prepareFinalizationWithSignal(signal?: AbortSignal) {
    if (this.prepared) return this.prepared.receipt
    if (this.closed) throw new Error('Export artifact is already closed.')
    this.closed = true
    await this.transcriptHandle.sync()
    if (this.stagingPath) {
      if (!this.exportManifest) throw new Error('Bundle export manifest was not written.')
      if (!this.bundleHandle) throw new Error('Bundle export destination is not open.')
      await this.resourceSpoolHandle?.sync()
      await finalizeSessionExportBundle({
        sources: this.bundleSources,
        destinationHandle: this.bundleHandle,
        exportManifest: this.exportManifest,
        ...(signal ? { signal } : {}),
      })
    }
    const artifactHandle = this.bundleHandle ?? this.transcriptHandle
    const identity = await artifactHandle.exactIdentity()
    const expectedArtifact = { dev: identity.device, ino: identity.inode }
    const receipt = {
      sha256: await digestFileHandle(artifactHandle, signal),
      sizeBytes: await artifactHandle.size(),
    }
    this.prepared = { receipt, expectedArtifact }
    return receipt
  }

  prepareFinalization = () =>
    Effect.tryPromise({
      try: (signal) => this.prepareFinalizationWithSignal(signal),
      catch: (cause) => sessionExportArtifactError('prepare-export-artifact-finalization', cause),
    })

  finalize = () =>
    Effect.tryPromise({
      try: async (signal) => {
        if (!this.prepared) await this.prepareFinalizationWithSignal(signal)
        const prepared = this.prepared
        if (!prepared) throw new Error('Export artifact finalization was not prepared.')
        if (this.operation.destinationRoot) {
          const sourceHandle = this.bundleHandle ?? this.transcriptHandle
          const installSource = await openUnlinkedScopedExportFile('install')
          try {
            await copyFileHandles(sourceHandle, installSource, { signal })
            await installSource.sync()
            const { device, inode } = await installSource.exactIdentity()
            await installExportArtifact(this.operation, { dev: device, ino: inode }, installSource)
            return
          } finally {
            await installSource.close().catch(() => undefined)
            await this.closeHandles()
          }
        } else {
          await this.closeHandles()
          await installExportArtifact(this.operation, prepared.expectedArtifact)
        }
        if (this.stagingPath) {
          await removeInOperationScope(this.operation, this.stagingPath, { recursive: true })
        }
      },
      catch: (cause) => sessionExportArtifactError('finalize-export-artifact', cause),
    })

  discard = () =>
    Effect.tryPromise({
      try: async () => {
        this.closed = true
        await this.closeHandles()
        if (this.operation.destinationRoot) return
        await removeInOperationScope(this.operation, this.operation.temporaryPath, {
          recursive: false,
        })
        if (this.stagingPath) {
          await removeInOperationScope(this.operation, this.stagingPath, { recursive: true })
        }
      },
      catch: (cause) => sessionExportArtifactError('discard-export-artifact', cause),
    })
}

function transcriptOnlySink(
  operation: SessionExportOperationRecord,
  transcriptHandle: ExclusiveFileHandle,
) {
  return new FilesystemSessionExportArtifactSink(operation, transcriptHandle, null, null, null, [])
}

/** A bundle sink; the handles opened so far are closed when opening the bundle fails. */
async function bundleSink(
  operation: SessionExportOperationRecord,
  transcriptHandle: ExclusiveFileHandle,
  stagingPath: string,
  openBundle: () => Promise<ExclusiveFileHandle>,
) {
  let bundleHandle: ExclusiveFileHandle | null = null
  let resourceSpoolHandle: ExclusiveFileHandle | null = null
  try {
    bundleHandle = await openBundle()
    resourceSpoolHandle = await openUnlinkedScopedExportFile('resources')
    return new FilesystemSessionExportArtifactSink(
      operation,
      transcriptHandle,
      stagingPath,
      bundleHandle,
      resourceSpoolHandle,
      [{ path: 'session.jsonl', handle: transcriptHandle }],
    )
  } catch (error) {
    await Promise.all(
      [transcriptHandle, bundleHandle, resourceSpoolHandle]
        .filter((handle): handle is ExclusiveFileHandle => handle !== null)
        .map((handle) => handle.close().catch(() => undefined)),
    )
    throw error
  }
}

async function openSink(operation: SessionExportOperationRecord) {
  const path = platformPath()
  if (!path.isAbsolute(operation.destinationPath)) {
    throw new Error('Export destination path must be absolute.')
  }
  await assertOperationPathScope(operation, operation.destinationPath)
  if (!operation.overwriteExisting && (await pathExists(operation.destinationPath))) {
    throw new Error('Export destination already exists; overwrite was not requested.')
  }
  if (operation.destinationRoot) {
    const transcriptHandle = await openUnlinkedScopedExportFile('transcript')
    if (operation.format !== 'bundle') return transcriptOnlySink(operation, transcriptHandle)
    return bundleSink(operation, transcriptHandle, 'unlinked-scoped-bundle', () =>
      openUnlinkedScopedExportFile('bundle'),
    )
  }
  const { artifactPath, stagingPath } = await prepareExportWorkingPaths(operation)
  const transcriptPath = stagingPath ? path.join(stagingPath, 'session.jsonl') : artifactPath
  const transcriptHandle = await openNewExportArtifact(transcriptPath)
  if (!stagingPath) return transcriptOnlySink(operation, transcriptHandle)
  return bundleSink(operation, transcriptHandle, stagingPath, async () => {
    await withFileSystem((fs) => fs.remove(transcriptPath))
    return openNewExportArtifact(artifactPath)
  })
}

export const FilesystemSessionExportArtifactWriterLive = Layer.succeed(
  SessionExportArtifactWriter,
  SessionExportArtifactWriter.of({
    open: (operation) =>
      Effect.tryPromise({
        try: () => openSink(operation),
        catch: (cause) => sessionExportArtifactError('open-export-artifact', cause),
      }),
    discard: (operation) =>
      Effect.tryPromise({
        try: () => discardOperationArtifacts(operation),
        catch: (cause) => sessionExportArtifactError('discard-export-artifact', cause),
      }),
    verifyInstalled: (operation, receipt) =>
      Effect.tryPromise({
        try: () => verifyInstalledExportArtifact(operation, receipt),
        catch: (cause) => sessionExportArtifactError('verify-installed-export-artifact', cause),
      }),
  }),
)
