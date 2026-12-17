import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Whether the temporary volume ignores case in names, as macOS APFS does by default. */
export function temporaryVolumeIgnoresCase() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'openwaggle-case-probe-'))
  try {
    mkdirSync(path.join(directory, 'Probe'))
    return existsSync(path.join(directory, 'probe'))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** `directory` with its own name upper-cased: another spelling of the same folder. */
export function otherCaseOf(directory: string) {
  return path.join(path.dirname(directory), path.basename(directory).toUpperCase())
}
