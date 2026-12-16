import { processEntryPaths } from '../adapters/process-entries/process-entry-paths'
import { linkStatus, openPinnedDirectory } from '../adapters/protected-files/protected-files'
import { getSafeChildEnv } from '../env'
import { platformPath } from '../platform/platform-services'
import { spawnChildScript } from '../adapters/process-entries/child-script-launcher'
import { type PinnedDirectoryCreatorJob } from './pinned-directory-creator-job'
import { releaseValidatedChild, waitForChildExit } from './validated-child-process'

/** The creator entry the main build emits beside the main bundle (process-entries/pinned-directory-creator-entry.ts). */
const PINNED_DIRECTORY_CREATOR_ENTRY = processEntryPaths.pinnedDirectoryCreator()

async function nearestExistingDirectory(targetDirectory: string) {
  const path = platformPath()
  let candidate = path.resolve(targetDirectory)
  const components: string[] = []
  while (true) {
    try {
      const handle = await openPinnedDirectory(candidate)
      return { directory: candidate, handle, components: components.reverse() }
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
      const parent = path.dirname(candidate)
      if (parent === candidate) throw error
      components.push(path.basename(candidate))
      candidate = parent
    }
  }
}

async function nearestExistingWindowsDirectory(targetDirectory: string) {
  const path = platformPath()
  let candidate = path.resolve(targetDirectory)
  const components: string[] = []
  while (true) {
    try {
      const stats = await linkStatus(candidate)
      if (stats.kind !== 'directory') {
        throw new Error('Directory creation encountered an untrusted path component.')
      }
      return { directory: candidate, stats, components: components.reverse() }
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
      const parent = path.dirname(candidate)
      if (parent === candidate) throw error
      components.push(path.basename(candidate))
      candidate = parent
    }
  }
}

interface PinnedComponentCreation {
  readonly mode: number
  readonly beforeMutation?: () => Promise<void>
  readonly beforeComponentMutation?: (component: string, index: number) => Promise<void>
}

/**
 * Creates one directory component through the helper process pinned to its parent's identity,
 * and returns the identity of the directory it created.
 */
async function createPinnedComponent({
  parentDirectory,
  parentIdentity,
  component,
  index,
  input,
}: {
  readonly parentDirectory: string
  readonly parentIdentity: string
  readonly component: string
  readonly index: number
  readonly input: PinnedComponentCreation
}) {
  const child = spawnChildScript(
    PINNED_DIRECTORY_CREATOR_ENTRY,
    {
      expectedDirectory: parentIdentity,
      mode: input.mode,
      component,
    } satisfies PinnedDirectoryCreatorJob,
    { cwd: parentDirectory, env: getSafeChildEnv(), stdio: ['pipe', 'pipe', 'pipe'] },
  )
  let output = ''
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    output += chunk
  })
  const exitCodePromise = waitForChildExit(child)
  const beforeComponentMutation = input.beforeComponentMutation
  await releaseValidatedChild({
    child,
    label: 'directory creation helper',
    ...(beforeComponentMutation
      ? { afterValidation: () => beforeComponentMutation(component, index) }
      : index === 0 && input.beforeMutation
        ? { afterValidation: input.beforeMutation }
        : {}),
  })
  const exitCode = await exitCodePromise
  if (exitCode !== 0) throw new Error('Directory creation escaped its pinned parent.')
  const expectedIdentity = output.match(/result=(\d+:\d+)$/)?.[1]
  if (!expectedIdentity) throw new Error('Directory creation helper returned no identity.')
  return expectedIdentity
}

async function ensureWindowsDirectoryPathPinned(
  input: PinnedComponentCreation & { readonly targetDirectory: string },
) {
  const existing = await nearestExistingWindowsDirectory(input.targetDirectory)
  let currentDirectory = existing.directory
  let currentStats = existing.stats
  for (const [index, component] of existing.components.entries()) {
    const expectedIdentity = await createPinnedComponent({
      parentDirectory: currentDirectory,
      parentIdentity: `${currentStats.device}:${currentStats.inode}`,
      component,
      index,
      input,
    })
    const nextDirectory = platformPath().join(currentDirectory, component)
    const nextStats = await linkStatus(nextDirectory)
    if (
      nextStats.kind !== 'directory' ||
      `${nextStats.device}:${nextStats.inode}` !== expectedIdentity
    ) {
      throw new Error('Directory component changed after its pinned creation.')
    }
    currentDirectory = nextDirectory
    currentStats = nextStats
  }
}

export async function ensureDirectoryPathPinned(input: {
  readonly targetDirectory: string
  readonly mode: number
  readonly beforeMutation?: () => Promise<void>
  readonly beforeComponentMutation?: (component: string, index: number) => Promise<void>
  readonly platform?: NodeJS.Platform
}) {
  if ((input.platform ?? process.platform) === 'win32') {
    await ensureWindowsDirectoryPathPinned(input)
    return
  }
  const existing = await nearestExistingDirectory(input.targetDirectory)
  let currentDirectory = existing.directory
  let currentHandle = existing.handle
  try {
    if (existing.components.length === 0) return
    for (const [index, component] of existing.components.entries()) {
      const stats = await currentHandle.status()
      const expectedIdentity = await createPinnedComponent({
        parentDirectory: currentDirectory,
        parentIdentity: `${stats.device}:${stats.inode}`,
        component,
        index,
        input,
      })
      const nextDirectory = platformPath().join(currentDirectory, component)
      const nextHandle = await openPinnedDirectory(nextDirectory)
      const nextStats = await nextHandle.status()
      if (`${nextStats.device}:${nextStats.inode}` !== expectedIdentity) {
        await nextHandle.close()
        throw new Error('Directory component changed after its pinned creation.')
      }
      await currentHandle.close()
      currentDirectory = nextDirectory
      currentHandle = nextHandle
    }
  } finally {
    await currentHandle.close().catch(() => undefined)
  }
}
