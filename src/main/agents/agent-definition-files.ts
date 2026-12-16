import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type { AgentDefinitionDocument, AgentDefinitionScope } from '@shared/types/agent-definition'
import { assertFilesystemWriteScope } from '../utils/filesystem-write-scope'
import { ensureDirectoryPathPinned } from '../utils/pinned-directory-creation'
import { mutateDefinitionInBoundDirectory } from './agent-definition-bound-mutation'
import { parseAgentDefinition } from './agent-definition-parser'
import { agentDefinitionPath } from './agent-definition-paths'
import {
  agentDefinitionDocumentDigest,
  serializeAgentDefinition,
} from './agent-definition-serializer'
import {
  MAX_AGENT_DEFINITION_SOURCE_BYTES,
  readCappedAgentDefinitionSource,
} from './agent-definition-source-reader'
import { ensureTrustedAgentDefinitionRoot } from './agent-definition-trusted-root'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { homeDirectory, temporaryDirectory } from '../adapters/platform/platform-info'
import {
  fileIdentityOf,
  fileIdentityText,
  sameFileIdentity,
} from '../adapters/filesystem/file-identity'
import {
  openGuardedFile,
  openPinnedDirectory,
  type ProtectedFileHandle,
} from '../adapters/protected-files/protected-files'
import { withFileSystem } from '../platform/platform-file-errors'

const OWNER_FILE_MODE = 0o600
const OWNER_DIRECTORY_MODE = 0o700

async function bindWindowsDefinitionDirectory(directory: string, rootPath: string) {
  const path = platformPath()
  const [bound, current, canonicalDirectory] = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* Effect.all(
        [fs.lstat(directory), fs.stat(directory), realPathAsStored(directory)],
        { concurrency: 'unbounded' },
      )
    }),
  )
  const relative = path.relative(rootPath, canonicalDirectory)
  const identity = fileIdentityOf(bound)
  if (
    bound.type !== 'Directory' ||
    !sameFileIdentity(identity, fileIdentityOf(current)) ||
    relative.startsWith('..') ||
    path.isAbsolute(relative)
  ) {
    throw new Error('Agent definition directory changed while it was being bound.')
  }
  return fileIdentityText(identity)
}

async function bindDescriptorDefinitionDirectory(directory: string) {
  const directoryHandle = await openPinnedDirectory(directory)
  try {
    const [bound, current] = await Promise.all([
      directoryHandle.status(),
      withFileSystem((fs) => fs.stat(directory)),
    ])
    if (!sameFileIdentity(bound, fileIdentityOf(current))) {
      throw new Error('Agent definition directory changed while it was being bound.')
    }
    return fileIdentityText(bound)
  } finally {
    await directoryHandle.close()
  }
}

async function confinedDefinitionDestination(input: {
  readonly projectPath: string
  readonly userHome?: string
  readonly scope: AgentDefinitionScope
  readonly name: string
  readonly beforeDirectoryMutation?: (component: string, index: number) => Promise<void>
  readonly platform: NodeJS.Platform
}) {
  const path = platformPath()
  const root = input.scope === 'user' ? (input.userHome ?? homeDirectory()) : input.projectPath
  if (input.scope === 'user') await ensureTrustedAgentDefinitionRoot(root, input.platform)
  const lexicalDestination = agentDefinitionPath(input)
  const initial = await assertFilesystemWriteScope({
    roots: [root],
    destinationPath: lexicalDestination,
  })
  await ensureDirectoryPathPinned({
    targetDirectory: path.dirname(initial.destinationPath),
    mode: OWNER_DIRECTORY_MODE,
    platform: input.platform,
    ...(input.beforeDirectoryMutation
      ? { beforeComponentMutation: input.beforeDirectoryMutation }
      : {}),
  })
  const verified = await assertFilesystemWriteScope({
    roots: [initial.rootPath],
    destinationPath: initial.destinationPath,
  })
  if (
    path.resolve(verified.rootPath) !== path.resolve(initial.rootPath) ||
    path.resolve(verified.destinationPath) !== path.resolve(initial.destinationPath)
  ) {
    throw new Error('Agent definition destination changed outside its selected scope.')
  }
  const directory = path.dirname(verified.destinationPath)
  const directoryIdentity =
    input.platform === 'win32'
      ? await bindWindowsDefinitionDirectory(directory, verified.rootPath)
      : await bindDescriptorDefinitionDirectory(directory)
  return {
    rootPath: initial.rootPath,
    destinationPath: verified.destinationPath,
    directoryIdentity,
  }
}

async function currentFile(destinationPath: string) {
  let handle: ProtectedFileHandle | undefined
  try {
    const entry = await withFileSystem((fs) => fs.lstat(destinationPath))
    if (entry.type !== 'File') {
      throw new Error('Agent definition destination is not a regular file.')
    }
    handle = await openGuardedFile(destinationPath)
    const stats = await handle.status()
    const current = await withFileSystem((fs) => fs.stat(destinationPath))
    if (stats.kind !== 'file') {
      throw new Error('Agent definition destination is not a regular file.')
    }
    if (
      !sameFileIdentity(stats, fileIdentityOf(entry)) ||
      !sameFileIdentity(stats, fileIdentityOf(current))
    ) {
      throw new Error('Agent definition destination changed while it was being bound.')
    }
    if (stats.size > MAX_AGENT_DEFINITION_SOURCE_BYTES) {
      throw new Error('Agent definition destination exceeds the 1 MiB size limit.')
    }
    const read = await readCappedAgentDefinitionSource(handle)
    if (read.bytesRead > MAX_AGENT_DEFINITION_SOURCE_BYTES) {
      throw new Error('Agent definition destination exceeds the 1 MiB size limit.')
    }
    const markdown = read.text()
    return {
      markdown,
      digest: agentDefinitionDocumentDigest(markdown),
      identity: fileIdentityText(stats),
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

export async function writeAgentDefinitionFile(input: {
  readonly projectPath: string
  readonly userHome?: string
  readonly scope: AgentDefinitionScope
  readonly document: AgentDefinitionDocument
  readonly replaceExisting: boolean
  readonly expectedContentDigest?: string
  readonly beforeMutation?: () => Promise<void>
  readonly beforeMutationSpawn?: () => Promise<void>
  readonly beforeDirectoryMutation?: (component: string, index: number) => Promise<void>
  readonly platform?: NodeJS.Platform
}) {
  const path = platformPath()
  const platform = input.platform ?? process.platform
  const markdown = serializeAgentDefinition(input.document)
  const parsed = parseAgentDefinition(markdown)
  const { rootPath, destinationPath, directoryIdentity } = await confinedDefinitionDestination({
    ...input,
    name: parsed.name,
    platform,
  })
  const directory = path.dirname(destinationPath)
  return (async () => {
    const current = await currentFile(destinationPath)
    if (current && !input.replaceExisting) {
      throw new Error(`Agent definition ${JSON.stringify(parsed.name)} already exists.`)
    }
    if (input.expectedContentDigest && current?.digest !== input.expectedContentDigest) {
      throw new Error('Agent definition changed since it was loaded.')
    }
    const workingRoot = await withFileSystem((fs) =>
      fs.makeTempDirectory({
        directory: temporaryDirectory(),
        prefix: 'openwaggle-agent-definition-',
      }),
    )
    const sourcePath = path.join(workingRoot, 'definition.pending')
    let sourceHandle: ProtectedFileHandle | undefined
    try {
      await withFileSystem((fs) =>
        Effect.andThen(
          fs.chmod(workingRoot, OWNER_DIRECTORY_MODE),
          fs.writeFileString(sourcePath, markdown, { flag: 'wx', mode: OWNER_FILE_MODE }),
        ),
      )
      sourceHandle = await openGuardedFile(sourcePath)
      await mutateDefinitionInBoundDirectory({
        rootPath,
        directory,
        destinationPath,
        pendingName: `.${parsed.name}.${globalThis.crypto.randomUUID()}.pending`,
        mode: current ? 'replace' : 'create',
        ...(current ? { expectedIdentity: current.identity } : {}),
        ...(current ? { expectedContentDigest: current.digest } : {}),
        expectedDirectoryIdentity: directoryIdentity,
        sourceHandle,
        sourceDigest: agentDefinitionDocumentDigest(markdown),
        platform,
        ...(input.beforeMutation ? { beforeMutation: input.beforeMutation } : {}),
        ...(input.beforeMutationSpawn ? { beforeSpawn: input.beforeMutationSpawn } : {}),
      })
    } finally {
      await sourceHandle?.close().catch(() => undefined)
      await withFileSystem((fs) => fs.remove(workingRoot, { recursive: true, force: true }))
    }
    return {
      name: parsed.name,
      scope: input.scope,
      destinationPath,
      contentDigest: agentDefinitionDocumentDigest(markdown),
    }
  })()
}

export async function deleteAgentDefinitionFile(input: {
  readonly projectPath: string
  readonly userHome?: string
  readonly scope: AgentDefinitionScope
  readonly name: string
  readonly expectedContentDigest?: string
  readonly beforeMutation?: () => Promise<void>
  readonly beforeMutationSpawn?: () => Promise<void>
  readonly platform?: NodeJS.Platform
}) {
  const path = platformPath()
  const platform = input.platform ?? process.platform
  const { rootPath, destinationPath, directoryIdentity } = await confinedDefinitionDestination({
    ...input,
    platform,
  })
  return (async () => {
    const current = await currentFile(destinationPath)
    if (!current) throw new Error(`Agent definition ${JSON.stringify(input.name)} was not found.`)
    if (input.expectedContentDigest && current.digest !== input.expectedContentDigest) {
      throw new Error('Agent definition changed since it was loaded.')
    }
    await mutateDefinitionInBoundDirectory({
      rootPath,
      directory: path.dirname(destinationPath),
      destinationPath,
      pendingName: '.unused',
      mode: 'delete',
      expectedIdentity: current.identity,
      expectedContentDigest: current.digest,
      expectedDirectoryIdentity: directoryIdentity,
      platform,
      ...(input.beforeMutation ? { beforeMutation: input.beforeMutation } : {}),
      ...(input.beforeMutationSpawn ? { beforeSpawn: input.beforeMutationSpawn } : {}),
    })
    return { name: input.name, scope: input.scope, destinationPath }
  })()
}
