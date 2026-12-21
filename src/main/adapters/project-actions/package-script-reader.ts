import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Result from 'effect/Result'
import {
  ACTION_DEFINITION_LIMITS,
  type DiscoveredProjectTask,
  type ProjectTaskDiscovery,
  type ProjectTaskReference,
  type ProjectTaskRefusal,
  type RefusedProjectTask,
} from '@shared/types/action-definitions'
import { platformPathFor, runPlatformEffect } from '../../platform/platform-services'
import { globPaths } from '../fast-glob/fast-glob'
import {
  isInvocableTaskName,
  limitDiscoveredTasks,
  type ProjectTaskReader,
  sameTaskReference,
  taskReadError,
} from './task-discovery-types'
import {
  matchesWorkspaceDirectory,
  type PackageManifest,
  packageManifest,
  workspaceDeclaration,
} from './package-workspaces'
import { actionPathWithin, isFolderChain } from './task-source-files'
import { isPlatformFailure } from '../../platform/platform-file-errors'

const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const LOCKFILES = [
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
] as const
const EXCLUDED_DIRECTORIES = [
  'node_modules',
  '.git',
  '.openwaggle',
  '.yarn',
  '.pnpm',
  'dist',
  'build',
  'coverage',
  'target',
  '.venv',
  'venv',
  '.next',
]
const WORKSPACE_GLOB_DEPTH = 16
async function runnerFor(workspace: string, directory: string, declared: string | undefined) {
  if (declared !== undefined) {
    const manager = declared.split('@')[0] ?? ''
    return PACKAGE_MANAGERS.has(manager)
      ? { runner: manager }
      : {
          runner: null,
          unavailableReason: `Unsupported packageManager: ${declared}. Use a custom command.`,
        }
  }
  let searchDirectory = directory
  while (true) {
    const runners = new Set<string>()
    // Lockfiles only establish presence; they can legitimately be larger than a task source.
    // Checked at once, then read in LOCKFILES order as if each were checked in turn.
    const directory = searchDirectory
    const checks = await runPlatformEffect(
      Effect.forEach(
        LOCKFILES,
        ([file, manager]) =>
          actionPathWithin(workspace, platformPathFor('posix').join(directory, file)).pipe(
            Effect.flatMap((path) => FileSystem.FileSystem.use((fs) => fs.access(path))),
            Effect.as(manager),
            Effect.result,
          ),
        { concurrency: 'unbounded' },
      ),
    )
    for (const check of checks) {
      if (Result.isSuccess(check)) {
        runners.add(check.success)
        continue
      }
      if (!isPlatformFailure(check.failure, 'NotFound')) throw check.failure
    }
    if (runners.size > 1) {
      return {
        runner: null,
        unavailableReason: 'Conflicting lockfiles. Declare packageManager in package.json.',
      }
    }
    const runner = runners.values().next().value
    if (runner) return { runner }
    if (searchDirectory === '.') return { runner: 'npm' }
    searchDirectory = platformPathFor('posix').dirname(searchDirectory)
  }
}

async function packageSources(workspace: string, manifest: PackageManifest) {
  const { patterns } = await workspaceDeclaration(workspace, manifest)
  if (patterns.length === 0) return ['package.json']
  const matches = await globPaths(patterns, {
    cwd: workspace,
    onlyDirectories: true,
    followSymbolicLinks: false,
    deep: WORKSPACE_GLOB_DEPTH,
    unique: true,
    ignore: EXCLUDED_DIRECTORIES.map((directory) => `**/${directory}/**`),
  })
  if (matches.length > ACTION_DEFINITION_LIMITS.WORKSPACE_PACKAGES) {
    throw new Error('Too many workspace packages to discover safely.')
  }
  const posix = platformPathFor('posix')
  return [
    ...new Set([
      'package.json',
      ...matches.sort().map((directory) => posix.join(posix.normalize(directory), 'package.json')),
    ]),
  ]
}

/**
 * Why a folder outside the declared workspaces is refused, when its package.json has the script
 * (ADR 0035). The reason names the file that declares them: the one an excluding pattern comes
 * from, else pnpm-workspace.yaml when there is one, package.json when it lists workspaces,
 * otherwise the file the project's runner reads.
 */
async function workspaceRefusal(
  workspace: string,
  root: PackageManifest,
  reference: ProjectTaskReference,
  declaration: {
    readonly pnpmFile: boolean
    readonly excludedBy?: { readonly pattern: string; readonly pnpmFile: boolean }
  },
) {
  // A package.json outside the workspaces was never read to run it, so an unreadable one only
  // goes without a reason, as before; the launch still names the reference it refused.
  const manifest = await packageManifest(workspace, reference.source).catch(() => null)
  if (
    manifest === null ||
    !isInvocableTaskName(reference.task) ||
    !Object.hasOwn(manifest.scripts ?? {}, reference.task)
  ) {
    return {}
  }
  const { excludedBy } = declaration
  const pnpm =
    excludedBy?.pnpmFile ??
    (declaration.pnpmFile ||
      (root.workspaces === undefined && (await rootRunsPnpm(workspace, root))))
  const refusal: ProjectTaskRefusal = {
    type: 'not-a-workspace',
    directory: reference.directory,
    declaredIn: pnpm ? 'pnpm-workspace.yaml' : 'package.json',
    ...(excludedBy === undefined ? {} : { excludedBy: excludedBy.pattern }),
  }
  return { refusal }
}

/**
 * Whether the root's runner is pnpm, for the wording of a refusal only: a lockfile that cannot be
 * checked leaves the reason naming package.json rather than dropping it.
 */
async function rootRunsPnpm(workspace: string, root: PackageManifest) {
  const found = await runnerFor(workspace, '.', root.packageManager).catch(() => null)
  return found?.runner === 'pnpm'
}

interface RequestedSources {
  readonly sources: readonly string[]
  readonly refusal?: ProjectTaskRefusal
}

async function requestedPackageSource(
  workspace: string,
  manifest: PackageManifest,
  reference: ProjectTaskReference,
) {
  const none: RequestedSources = { sources: [] }
  const directory = reference.directory
  if (reference.source !== platformPathFor('posix').join(directory, 'package.json')) return none
  if (directory === '.') return { ...none, sources: ['package.json'] }
  const segments = directory.split('/')
  if (
    segments.length > WORKSPACE_GLOB_DEPTH ||
    segments.some(
      (segment) =>
        !segment || segment === '.' || segment === '..' || EXCLUDED_DIRECTORIES.includes(segment),
    )
  ) {
    return none
  }
  const { patterns, pnpmFile, pnpmPatterns } = await workspaceDeclaration(workspace, manifest)
  const ancestors = segments.map((_, index) => segments.slice(0, index + 1).join('/'))
  const declared = patterns.some(
    (pattern) => !pattern.startsWith('!') && matchesWorkspaceDirectory(directory, pattern),
  )
  const excludedBy = patterns.find(
    (pattern) =>
      pattern.startsWith('!') &&
      ancestors.some((ancestor) => matchesWorkspaceDirectory(ancestor, pattern.slice(1))),
  )
  if (!(await isFolderChain(workspace, segments))) return none
  if (declared && excludedBy === undefined) return { ...none, sources: [reference.source] }
  const refused: RequestedSources = {
    ...none,
    ...(await workspaceRefusal(workspace, manifest, reference, {
      pnpmFile,
      ...(declared && excludedBy !== undefined
        ? { excludedBy: { pattern: excludedBy, pnpmFile: pnpmPatterns.has(excludedBy) } }
        : {}),
    })),
  }
  return refused
}

/** One package source's tasks and diagnostics. Only a source that was read checks the task limit. */
async function packageSourceTasks(
  workspace: string,
  source: string,
  root: PackageManifest,
  requested?: ProjectTaskReference,
) {
  const tasks: DiscoveredProjectTask[] = []
  const diagnostics: { source: string; message: string }[] = []
  try {
    const manifest = source === 'package.json' ? root : await packageManifest(workspace, source)
    if (manifest === null) return { source, tasks, diagnostics, read: false }
    const directory = platformPathFor('posix').dirname(source)
    const runner = await runnerFor(
      workspace,
      directory,
      manifest.packageManager ?? root.packageManager,
    )
    for (const [task, description] of Object.entries(manifest.scripts ?? {})) {
      const reference = { provider: 'package-script' as const, source, task, directory }
      if (requested && !sameTaskReference(reference, requested)) continue
      if (!isInvocableTaskName(task)) {
        diagnostics.push({ source, message: `Unsupported task name: ${task}` })
        continue
      }
      tasks.push({
        reference,
        group: manifest.name ?? directory,
        description,
        ...runner,
      })
    }
    return { source, tasks, diagnostics, read: true }
  } catch (error) {
    diagnostics.push(taskReadError(source, error))
    return { source, tasks, diagnostics, read: false }
  }
}

async function list(workspace: string, requested?: ProjectTaskReference) {
  const tasks: DiscoveredProjectTask[] = []
  const diagnostics: { source: string; message: string }[] = []
  let root: Awaited<ReturnType<typeof packageManifest>>
  try {
    root = await packageManifest(workspace, 'package.json')
  } catch (error) {
    return {
      tasks,
      diagnostics: [taskReadError('package.json', error)],
    } satisfies ProjectTaskDiscovery
  }
  if (root === null) return { tasks, diagnostics } satisfies ProjectTaskDiscovery
  let sources: readonly string[] = ['package.json']
  const refused: RefusedProjectTask[] = []
  try {
    if (requested) {
      const resolved = await requestedPackageSource(workspace, root, requested)
      sources = resolved.sources
      if (resolved.refusal) refused.push({ reference: requested, refusal: resolved.refusal })
    } else {
      sources = await packageSources(workspace, root)
    }
  } catch (error) {
    diagnostics.push(taskReadError('package.json / pnpm-workspace.yaml', error))
  }
  // Sources are read at once and gathered in order. The limit applies to the tasks gathered so
  // far after each source, and every source past it reports that, as when each was read in turn.
  const selected = requested ? sources.filter((source) => source === requested.source) : sources
  const results = await Promise.all(
    selected.map((source) => packageSourceTasks(workspace, source, root, requested)),
  )
  for (const result of results) {
    tasks.push(...result.tasks)
    diagnostics.push(...result.diagnostics)
    if (!result.read || requested) continue
    try {
      limitDiscoveredTasks(tasks, ACTION_DEFINITION_LIMITS.DISCOVERED_TASKS)
    } catch (error) {
      diagnostics.push(taskReadError(result.source, error))
    }
  }
  return {
    tasks: tasks.slice(0, ACTION_DEFINITION_LIMITS.DISCOVERED_TASKS),
    diagnostics,
    ...(refused.length ? { refused } : {}),
  } satisfies ProjectTaskDiscovery
}

export const packageScriptReader: ProjectTaskReader = { provider: 'package-script', list }
