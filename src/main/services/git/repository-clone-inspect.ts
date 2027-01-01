import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  InspectCloneDestinationResult,
  RepositoryCloneDestinationInput,
} from '@shared/types/repository-clone'
import { foldsNameCase, sourceControlHostName } from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { runGit } from '../../adapters/git/run-git'
import { isSameFolder } from '../../adapters/git/worktree-failures'
import { isPlatformFailure } from '../../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { parseRemoteLocation, type RemoteLocation } from '../source-control/remote-location'
import { canonicalClonePathKey, isClonePathActive } from './repository-clone-directory'
import {
  fetchUrlsFromRemoteListing,
  isSameCloneUrlRemote,
  type ParsedCloneUrl,
} from './repository-clone-url'

/*
 * Inspects a clone destination folder (issue #702 story 69): validates parent folder and folder
 * name, detects an existing clone of the exact same repository so the user can add it as a project
 * without cloning again, and refuses occupied, in-flight, or invalid destinations.
 */

const MAX_FOLDER_NAME_LENGTH = 255
const MAX_CONTROL_CODE = 0x1f
const DEL_CONTROL_CODE = 0x7f
const PATH_SEPARATOR_PATTERN = /[/\\]/u

function hasControlCharacter(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= MAX_CONTROL_CODE || code === DEL_CONTROL_CODE) return true
  }
  return false
}

/** Validates the parent directory and single-segment folder name before touching the filesystem. */
export function validateCloneDestinationNames(parentDirectory: string, folderName: string) {
  const parent = parentDirectory.trim()
  const folder = folderName.trim()
  const path = platformPath()
  if (parent.length === 0) {
    return { ok: false as const, fullPath: null, reason: 'Choose a parent folder.' }
  }
  if (!path.isAbsolute(parent) || hasControlCharacter(parent)) {
    return {
      ok: false as const,
      fullPath: null,
      reason: 'Parent folder must be an absolute path.',
    }
  }
  if (folder.length === 0) {
    return { ok: false as const, fullPath: null, reason: 'Enter a folder name.' }
  }
  if (
    folder.length > MAX_FOLDER_NAME_LENGTH ||
    folder === '.' ||
    folder === '..' ||
    PATH_SEPARATOR_PATTERN.test(folder) ||
    hasControlCharacter(folder)
  ) {
    return {
      ok: false as const,
      fullPath: null,
      reason: 'Folder name must be a single folder name with no slashes or special characters.',
    }
  }
  return { ok: true as const, parent, folder, fullPath: path.join(parent, folder) }
}

/** Whether a parsed Git remote URL points to `expected` (host + owner/repository). */
export function isSameCloneRepository(
  remote: RemoteLocation,
  expected: SourceControlRepositoryIdentity,
) {
  const expectedHost = expected.host.toLowerCase()
  const hostMatches = remote.sshTransport
    ? remote.host.toLowerCase() === sourceControlHostName(expectedHost)
    : remote.webAuthority.toLowerCase() === expectedHost
  if (!hostMatches) return false
  if (foldsNameCase(expected.provider)) {
    return (
      remote.owner.toLowerCase() === expected.owner.toLowerCase() &&
      remote.repository.toLowerCase() === expected.repository.toLowerCase()
    )
  }
  return remote.owner === expected.owner && remote.repository === expected.repository
}

type PathEntryState =
  | { readonly kind: 'missing' }
  | { readonly kind: 'directory' }
  | { readonly kind: 'other' }
  | { readonly kind: 'unreadable' }

function statEntry(targetPath: string, followSymlinks: boolean) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      (followSymlinks ? fs.stat(targetPath) : fs.lstat(targetPath)).pipe(
        Effect.map((info) => {
          const state: PathEntryState =
            info.type === 'Directory' ? { kind: 'directory' } : { kind: 'other' }
          return state
        }),
        Effect.catch((error) => {
          const state: PathEntryState = isPlatformFailure(error, 'NotFound')
            ? { kind: 'missing' }
            : { kind: 'unreadable' }
          return Effect.succeed(state)
        }),
      ),
    ),
  )
}

/**
 * Primary remote's fetch URL from `git remote -v`: `origin` when present, else the single
 * configured remote (matching `resolveSourceControlRemote` / `ChangeRequestProjectCatalogue`).
 */
function primaryFetchUrlFromRemoteListing(stdout: string) {
  const remotes = new Map<string, string>()
  for (const line of stdout.split('\n')) {
    const groups = /^(?<name>\S+)\t(?<url>.+)\s+\(fetch\)\s*$/u.exec(line.trim())?.groups
    if (groups?.name !== undefined && groups.url !== undefined && !remotes.has(groups.name)) {
      remotes.set(groups.name, groups.url.trim())
    }
  }
  const origin = remotes.get('origin')
  if (origin !== undefined) return origin
  if (remotes.size === 1) return remotes.values().next().value ?? null
  return null
}

function occupied(fullPath: string, reason: string) {
  const result: InspectCloneDestinationResult = { status: 'occupied', fullPath, reason }
  return result
}

function invalid(fullPath: string | null, reason: string) {
  const result: InspectCloneDestinationResult = { status: 'invalid', fullPath, reason }
  return result
}

async function inspectExistingDirectory(
  fullPath: string,
  expected: SourceControlRepositoryIdentity,
) {
  const topLevel = await runGit(fullPath, ['rev-parse', '--show-toplevel'])
  const isOwnRepo = topLevel.code === 0 && (await isSameFolder(topLevel.stdout.trim(), fullPath))
  if (!isOwnRepo) {
    return occupied(
      fullPath,
      `This folder already exists and is not a clone of ${expected.owner}/${expected.repository}. Choose another folder or name.`,
    )
  }
  const remotes = await runGit(fullPath, ['remote', '-v'])
  if (remotes.code === 0) {
    const primaryUrl = primaryFetchUrlFromRemoteListing(remotes.stdout)
    const parsed = primaryUrl === null ? null : parseRemoteLocation(primaryUrl)
    if (parsed !== null && isSameCloneRepository(parsed, expected)) {
      const existing: InspectCloneDestinationResult = { status: 'existing-clone', fullPath }
      return existing
    }
  }
  return occupied(
    fullPath,
    'This folder already holds a different Git repository. Choose another folder or name.',
  )
}

async function inspectExistingUrlDirectory(
  fullPath: string,
  parsedUrl: ParsedCloneUrl,
  expectedRepository: SourceControlRepositoryIdentity | null,
) {
  if (expectedRepository !== null) {
    return inspectExistingDirectory(fullPath, expectedRepository)
  }
  const topLevel = await runGit(fullPath, ['rev-parse', '--show-toplevel'])
  const isOwnRepo = topLevel.code === 0 && (await isSameFolder(topLevel.stdout.trim(), fullPath))
  if (!isOwnRepo) {
    return occupied(
      fullPath,
      `This folder already exists and is not a clone of ${parsedUrl.displayName}. Choose another folder or name.`,
    )
  }
  const remotes = await runGit(fullPath, ['remote', '-v'])
  if (remotes.code === 0) {
    const urls = fetchUrlsFromRemoteListing(remotes.stdout)
    if (urls.some((remoteUrl) => isSameCloneUrlRemote(remoteUrl, parsedUrl))) {
      const existing: InspectCloneDestinationResult = { status: 'existing-clone', fullPath }
      return existing
    }
  }
  return occupied(
    fullPath,
    'This folder already holds a different Git repository. Choose another folder or name.',
  )
}

async function inspectDestinationCommon(parentDirectory: string, folderName: string) {
  const names = validateCloneDestinationNames(parentDirectory, folderName)
  if (!names.ok) return { done: true as const, result: invalid(names.fullPath, names.reason) }
  const parentState = await statEntry(names.parent, true)
  if (parentState.kind === 'missing') {
    return { done: true as const, result: invalid(names.fullPath, 'Parent folder does not exist.') }
  }
  if (parentState.kind === 'other') {
    return {
      done: true as const,
      result: invalid(names.fullPath, 'Parent path is a file, not a folder.'),
    }
  }
  if (parentState.kind === 'unreadable') {
    return {
      done: true as const,
      result: invalid(names.fullPath, 'Parent folder cannot be read.'),
    }
  }
  if (isClonePathActive(await canonicalClonePathKey(names.fullPath))) {
    return {
      done: true as const,
      result: occupied(names.fullPath, 'A clone into this folder is already in progress.'),
    }
  }
  const targetState = await statEntry(names.fullPath, false)
  if (targetState.kind === 'missing') {
    const ready: InspectCloneDestinationResult = { status: 'ready', fullPath: names.fullPath }
    return { done: true as const, result: ready }
  }
  if (targetState.kind === 'other') {
    return {
      done: true as const,
      result: occupied(
        names.fullPath,
        'A file already exists at this path. Choose another folder or name.',
      ),
    }
  }
  if (targetState.kind === 'unreadable') {
    return {
      done: true as const,
      result: occupied(
        names.fullPath,
        'This folder could not be read. Choose another folder or name.',
      ),
    }
  }
  return { done: false as const, fullPath: names.fullPath }
}

/**
 * Checks whether `parentDirectory`/`folderName` is ready for a new clone, already holds a clone
 * of `repository`, is occupied by something else (including an in-flight clone), or is invalid.
 */
export async function inspectCloneDestination(input: RepositoryCloneDestinationInput) {
  const checked = await inspectDestinationCommon(input.parentDirectory, input.folderName)
  if (checked.done) return checked.result
  return inspectExistingDirectory(checked.fullPath, input.repository)
}

/**
 * Checks whether `parentDirectory`/`folderName` is ready for cloning `parsedUrl` (with optional
 * matched provider `expectedRepository`).
 */
export async function inspectCloneUrlDestination(input: {
  readonly parentDirectory: string
  readonly folderName: string
  readonly parsedUrl: ParsedCloneUrl
  readonly expectedRepository: SourceControlRepositoryIdentity | null
}) {
  const checked = await inspectDestinationCommon(input.parentDirectory, input.folderName)
  if (checked.done) return checked.result
  return inspectExistingUrlDirectory(checked.fullPath, input.parsedUrl, input.expectedRepository)
}
