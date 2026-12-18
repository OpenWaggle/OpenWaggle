/**
 * What the top-level router reads from the machine: the boot shim routes every launch with it
 * before the main bundle and Effect load (A-F15), and the main bundle routes again with the same.
 */
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import type { TopLevelCliEnvironment } from '../top-level-cli-route'

function pathKind(absolutePath: string) {
  try {
    const stats = statSync(absolutePath)
    if (stats.isDirectory()) return 'directory' as const
    return 'file' as const
  } catch {
    return 'missing' as const
  }
}

/** A launch from a directory that was since deleted must still reach the desktop app. */
function workingDirectory() {
  try {
    return process.cwd()
  } catch {
    return homedir()
  }
}

export function nodeTopLevelCliEnvironment(isPackaged: boolean) {
  const environment: TopLevelCliEnvironment = {
    workingDirectory: workingDirectory(),
    homeDirectory: homedir(),
    // `node:path` itself, by name: a default import would add an ES module helper to the boot shim.
    path: process.platform === 'win32' ? win32 : posix,
    pathKind,
    isPackaged,
  }
  return environment
}
