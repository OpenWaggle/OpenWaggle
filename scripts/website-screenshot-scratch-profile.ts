import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { stopElectronQaSessionHost } from './electron-qa-shutdown'

/** The scratch profile's parent on macOS and Linux: its short paths show in Settings > Worktrees. */
const POSIX_TEMP_DIR = '/tmp'
/** The app's user data folder name, as a packaged install names it. */
const APP_DATA_NAME = 'openwaggle'

export interface ScratchProfile {
  readonly root: string
  readonly userDataDir: string
  readonly homeDir: string
}

/**
 * The scratch profile's parent. Its path shows in Settings > Worktrees and the Hive, so it uses
 * the plain system temporary directory rather than an agent's long per-Session scratch path.
 */
function scratchBase() {
  return process.platform === 'win32' ? os.tmpdir() : POSIX_TEMP_DIR
}

/**
 * Where an installed app keeps its user data, inside the scratch HOME. Settings shows paths under
 * HOME with `~`, so a folder there, such as the Memory notes folder, reads as it does for a
 * person (`~/Library/Application Support/openwaggle/…`) instead of a random scratch path.
 */
function userDataUnderHome(homeDir: string) {
  if (process.platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', APP_DATA_NAME)
  }
  if (process.platform === 'win32') return path.join(homeDir, 'AppData', 'Roaming', APP_DATA_NAME)
  return path.join(homeDir, '.config', APP_DATA_NAME)
}

/** A fresh scratch root with its HOME and, inside HOME, the app's user data folder. */
export async function createScratchProfile() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(scratchBase(), 'openwaggle-shots-')))
  const homeDir = path.join(root, 'home')
  const profile: ScratchProfile = { root, homeDir, userDataDir: userDataUnderHome(homeDir) }
  await fs.mkdir(profile.userDataDir, { recursive: true })
  return profile
}

/**
 * The Session Host is detached from the GUI and would keep the profile's SQLite files open, so it
 * is stopped first. A Host that did not stop keeps its profile: deleting files a live Host holds
 * open is worse than leaving a scratch directory behind.
 */
export async function releaseScratchProfile(profile: ScratchProfile) {
  try {
    await stopElectronQaSessionHost(profile.userDataDir)
  } catch (error) {
    console.error(`[website-shots] Session Host shutdown failed; kept ${profile.root}`, error)
    process.exitCode = 1
    return
  }
  await fs.rm(profile.root, { recursive: true, force: true })
}
