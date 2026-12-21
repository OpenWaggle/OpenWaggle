/**
 * The memory files of other tools on the Session Host's computer (#622 slice 16, maintainer
 * decision 2026-12-18 Q21), read and never changed:
 *
 * - Hermes Agent: `memories/MEMORY.md` and `USER.md` in its home (`HERMES_HOME`, else `~/.hermes`;
 *   `%LOCALAPPDATA%\hermes` on Windows) and in each profile's home, `profiles/<name>/`.
 * - OpenClaw: `MEMORY.md` and `USER.md` in its workspace, `~/.openclaw/workspace`. Its daily notes
 *   in `memory/` are not imported.
 *
 * Another coding agent's per-repository memory waits for Project notes (stage 7), and instruction
 * files such as `AGENTS.md` hold instructions, not notes, so neither is looked for.
 */
import type {
  MemoryImportFile,
  MemoryImportSource,
  MemoryImportTool,
} from '@shared/types/memory-note-import'
import { homeDirectory, osPlatform } from '../../adapters/platform/platform-info'
import { hermesMemoryEntries, markdownNoteEntries } from '../../domain/memory/note-import-entries'
import { readEnvironmentVariables } from '../../env'
import { createLogger } from '../../logger'
import {
  failureMessage,
  fileSizeBytes,
  isMissingPath,
  withFileSystem,
} from '../../platform/platform-file-errors'
import { platformPath } from '../../platform/platform-services'

const logger = createLogger('memory')

/** Larger than any memory file a tool keeps (Hermes caps its two at a few thousand characters). */
export const MEMORY_IMPORT_FILE_MAX_BYTES = 1024 * 1024

const MEMORY_FILES = ['MEMORY.md', 'USER.md'] as const

export interface MemoryImportLocations {
  readonly home: string
  /** Hermes's root folder, which holds the default profile and `profiles/`. */
  readonly hermesRoot: string
}

/**
 * Hermes's root, as Hermes resolves it: an absolute `HERMES_HOME` (a profile's home,
 * `<root>/profiles/<name>`, names its root), else the platform default.
 */
export function hermesRootFolder(input: {
  readonly home: string
  readonly platform: string
  readonly environment: { readonly HERMES_HOME?: string; readonly LOCALAPPDATA?: string }
}) {
  const path = platformPath()
  const configured = input.environment.HERMES_HOME?.trim()
  if (configured && path.isAbsolute(configured)) {
    const profiles = path.dirname(configured)
    return path.basename(profiles) === 'profiles' ? path.dirname(profiles) : configured
  }
  if (input.platform === 'win32') {
    const local = input.environment.LOCALAPPDATA?.trim()
    return path.join(local || path.join(input.home, 'AppData', 'Local'), 'hermes')
  }
  return path.join(input.home, '.hermes')
}

/** Where this Host looks: the user's home and Hermes's root from its environment. */
export function memoryImportLocations() {
  const home = homeDirectory()
  const locations: MemoryImportLocations = {
    home,
    hermesRoot: hermesRootFolder({
      home,
      platform: osPlatform(),
      environment: readEnvironmentVariables(['HERMES_HOME', 'LOCALAPPDATA']),
    }),
  }
  return locations
}

/** The file's text, or null when it is not there. Rejects when it is too large or unreadable. */
export async function readMemoryFile(file: string) {
  try {
    const info = await withFileSystem((fs) => fs.stat(file))
    if (info.type !== 'File') return null
    if (fileSizeBytes(info) > MEMORY_IMPORT_FILE_MAX_BYTES) {
      throw new Error('This file is larger than 1 MB, more than a memory file holds.')
    }
    return await withFileSystem((fs) => fs.readFileString(file))
  } catch (error) {
    if (isMissingPath(error)) return null
    throw error
  }
}

/** A Markdown file the person chose to import, with its name. Rejects when it cannot be read. */
export async function readChosenMemoryFile(file: string) {
  const text = await readMemoryFile(file)
  if (text === null) throw new Error('This file is no longer there. Choose another.')
  const chosen: MemoryImportFile = { name: platformPath().basename(file), text }
  return chosen
}

/** The entries of a tool's memory file. */
export function memoryFileEntries(tool: MemoryImportTool, text: string) {
  return tool === 'hermes' ? hermesMemoryEntries(text) : markdownNoteEntries(text)
}

/** The names of Hermes's profiles, in order; a deleted profile's `.deleted` folder is not one. */
async function hermesProfiles(root: string) {
  const folder = platformPath().join(root, 'profiles')
  try {
    const entries = await withFileSystem((fs) => fs.readDirectoryEntries(folder))
    return entries
      .filter((entry) => entry.type === 'Directory' && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .toSorted()
  } catch (error) {
    if (!isMissingPath(error)) {
      logger.warn('Hermes profiles could not be listed', { error: failureMessage(error) })
    }
    return []
  }
}

interface Candidate {
  readonly tool: MemoryImportTool
  readonly folder: string
  readonly profile?: string
}

async function sourcesIn(candidate: Candidate) {
  const path = platformPath()
  const found: MemoryImportSource[] = []
  for (const file of MEMORY_FILES) {
    const filePath = path.join(candidate.folder, file)
    const text = await readMemoryFile(filePath).catch((error: unknown) => {
      logger.warn('A memory file to import could not be read', { error: failureMessage(error) })
      return null
    })
    if (text === null) continue
    found.push({
      tool: candidate.tool,
      file,
      ...(candidate.profile === undefined ? {} : { profile: candidate.profile }),
      path: filePath,
      entries: memoryFileEntries(candidate.tool, text).length,
    })
  }
  return found
}

/** Every memory file of Hermes (each profile included) and OpenClaw here, with its entry count. */
export async function findMemoryImportSources(locations: MemoryImportLocations) {
  const path = platformPath()
  const profiles = await hermesProfiles(locations.hermesRoot)
  const candidates: Candidate[] = [
    { tool: 'hermes', folder: path.join(locations.hermesRoot, 'memories') },
    ...profiles.map((profile) => ({
      tool: 'hermes' as const,
      folder: path.join(locations.hermesRoot, 'profiles', profile, 'memories'),
      profile,
    })),
    { tool: 'openclaw', folder: path.join(locations.home, '.openclaw', 'workspace') },
  ]
  const found = await Promise.all(candidates.map(sourcesIn))
  return found.flat()
}
