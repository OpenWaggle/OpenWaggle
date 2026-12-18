import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'
import { mainHostBuildConfig } from '../vite/main-host-entry'

let directory: string | undefined

afterEach(async () => {
  if (directory) await fs.rm(directory, { recursive: true, force: true })
  directory = undefined
})

/** Builds `source` as the Host's Node entry would be built, into a folder of its own. */
async function buildHostEntry(source: string) {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-host-entry-'))
  const entry = path.join(directory, 'entry.ts')
  await fs.writeFile(entry, source)
  await build({
    ...mainHostBuildConfig({ outDir: path.join(directory, 'out'), define: {}, alias: [], entry }),
    logLevel: 'silent',
  })
  return fs.readFile(path.join(directory, 'out', 'host-main.js'), 'utf8')
}

describe("the Session Host Node entry's build (ADR 0090)", () => {
  it('fails when the Host imports electron, instead of leaving a require for run time', async () => {
    await expect(
      buildHostEntry("import { app } from 'electron'\nconsole.log(app.getName())\n"),
    ).rejects.toThrow(/imports electron/u)
  })

  // PR #640 review: only static imports were checked, so a lazy `import('electron')` passed.
  it('fails when the Host imports electron lazily', async () => {
    await expect(
      buildHostEntry("void import('electron').then((electron) => console.log(electron))\n"),
    ).rejects.toThrow(/imports electron/u)
  })

  it('builds a Host that imports no electron', async () => {
    const built = await buildHostEntry("import path from 'node:path'\nconsole.log(path.sep)\n")

    expect(built).not.toMatch(/require\(["'`]electron["'`]\)/u)
  })
})
