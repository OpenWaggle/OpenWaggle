import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  filesUnder,
  importGraph,
  REPOSITORY_ROOT as ROOT,
  runtimeImports,
  SOURCE_EXTENSIONS,
} from './source-import-graph'

/**
 * A process Electron runs that loads code reading a Host shell slot (ADR 0090) binds the Electron
 * Host shell first, as `index.ts` does: an unbound slot throws `HostShellUnboundError` at its first
 * read. The Windows protected-staging fixture staged a credential without it, so starting the
 * bound child scripts read the unbound child script runtime and failed (PR #640 CI).
 *
 * An Electron entry is a script or fixture outside the app's own source that imports `electron`.
 */
const HOST_SHELL_SLOT = path.join(ROOT, 'src', 'main', 'host-shell', 'host-shell-slot.ts')
const ELECTRON_BINDING = path.join(ROOT, 'src', 'main', 'desktop-shell', 'host-shell-electron.ts')
const ENTRY_ROOTS = ['scripts', 'tests'].map((folder) => path.join(ROOT, folder))

/** The Electron entries among `files` that reach a slot and never bind the Electron Host shell. */
function unboundElectronEntries(
  files: readonly string[],
  overrides: Readonly<Record<string, string>> = {},
) {
  const read = (file: string) => overrides[file] ?? fs.readFileSync(file, 'utf8')
  const reaches = importGraph(read)
  return files
    .filter((file) => !/\.test\.m?tsx?$/u.test(file))
    .filter((file) => runtimeImports(read(file), file).packages.includes('electron'))
    .filter((file) => reaches(file, HOST_SHELL_SLOT) && !reaches(file, ELECTRON_BINDING))
    .map((file) => path.relative(ROOT, file))
}

const ENTRIES = ENTRY_ROOTS.flatMap((root) => filesUnder(root, SOURCE_EXTENSIONS))

describe('Electron entries and the Host shell', () => {
  it('binds the Electron Host shell in every Electron entry that loads a Host shell slot', () => {
    expect(unboundElectronEntries(ENTRIES)).toEqual([])
  })

  it('flags the Windows protected-staging fixture once its binding is removed', () => {
    const fixture = path.join(
      ROOT,
      'scripts/qa/__tests__/fixtures/windows-protected-staging.fixture.ts',
    )
    const source = fs.readFileSync(fixture, 'utf8')
    const unbound = source.replace(
      /^import '\.\.\/\.\.\/\.\.\/\.\.\/src\/main\/desktop-shell\/host-shell-electron'\n/mu,
      '',
    )
    expect(unbound).not.toBe(source)

    expect(unboundElectronEntries([fixture], { [fixture]: unbound })).toEqual([
      path.relative(ROOT, fixture),
    ])
  })
})
