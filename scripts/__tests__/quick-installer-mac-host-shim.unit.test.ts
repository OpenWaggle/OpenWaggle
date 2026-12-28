import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { managedCliShimContent } from '../../src/main/services/cli-shim-content'

const execFileAsync = promisify(execFile)
const itPosix = process.platform === 'win32' ? it.skip : it
const SHIM_START =
  '  APP_EXECUTABLE="${APPLICATIONS_DIR}/$(basename "${APP_PATH}")/Contents/MacOS/OpenWaggle"'
const SHIM_END = '  } > "${SHIM_TEMP_PATH}"'

/** The installer's macOS shim block, from the app executable to the written temporary file. */
function macShimBlock(source: string) {
  const start = source.indexOf(SHIM_START)
  const end = source.indexOf(SHIM_END, start)
  if (start < 0 || end <= start) throw new Error('The installer macOS shim block was not found.')
  return source.slice(start, end + SHIM_END.length)
}

/**
 * The app writes the macOS shim when it starts and the quick installer writes it at install time;
 * both must write the same text, or the app would replace the installer's shim as outdated, and a
 * shim without the host line runs `openwaggle host` on Electron, which aborts in a shell of an
 * ended login (ADR 0110).
 */
describe('quick installer macOS shim', () => {
  itPosix('writes the same shim as the app, with a quote in the app path', async () => {
    const source = await fs.readFile(path.join(import.meta.dirname, '..', 'install.sh'), 'utf8')
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-installer-mac-shim-'))
    try {
      const applications = path.join(directory, "Apps 'quoted'")
      const script = `set -eu
CLI_SHIM_MARKER='# Managed by OpenWaggle. Bundled CLI command.'
APPLICATIONS_DIR="$1"
APP_PATH=/Volumes/OpenWaggle/OpenWaggle.app
INSTALL_DIR="$2"
${macShimBlock(source)}
cat "\${SHIM_TEMP_PATH}"
`
      const { stdout } = await execFileAsync('sh', ['-c', script, 'sh', applications, directory])
      expect(stdout).toBe(
        managedCliShimContent({
          platform: 'darwin',
          homeDirectory: directory,
          executablePath: `${applications}/OpenWaggle.app/Contents/MacOS/OpenWaggle`,
        }),
      )
      expect(stdout).toContain('ELECTRON_RUN_AS_NODE=1')
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  })
})
