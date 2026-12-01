import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { isInvokedDirectly } from '../direct-invocation'
import { bunExecutable, nodeRuntime } from '../node-runtime'

let root = ''

afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true })
  root = ''
})

function scriptBehindSymlink() {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ow-direct-invocation-')))
  const real = path.join(root, 'real')
  fs.mkdirSync(real)
  const script = path.join(real, 'probe.mjs')
  fs.writeFileSync(script, '')
  const link = path.join(root, 'link')
  // A junction needs no privilege on Windows and is a plain directory symlink elsewhere.
  fs.symlinkSync(real, link, 'junction')
  return { script, throughLink: path.join(link, 'probe.mjs') }
}

describe('isInvokedDirectly', () => {
  it('matches a script started through a symlinked directory, as Node resolves import.meta.url', () => {
    const { script, throughLink } = scriptBehindSymlink()
    // Node keeps argv[1] as typed and gives the module its real path.
    expect(pathToFileURL(throughLink).href).not.toBe(pathToFileURL(script).href)
    expect(isInvokedDirectly(pathToFileURL(script).href, ['node', throughLink])).toBe(true)
    expect(isInvokedDirectly(pathToFileURL(script).href, ['node', script])).toBe(true)
  })

  it('does not match a module another script imports, or a run with no script', () => {
    const { script } = scriptBehindSymlink()
    const other = path.join(path.dirname(script), 'other.mjs')
    expect(isInvokedDirectly(pathToFileURL(script).href, ['node', other])).toBe(false)
    expect(isInvokedDirectly(pathToFileURL(script).href, ['node'])).toBe(false)
    expect(isInvokedDirectly('data:text/javascript,1', ['node', script])).toBe(false)
  })

  it('matches by the path as typed when the file is gone, so a deleted script still compares', () => {
    const { script } = scriptBehindSymlink()
    fs.rmSync(script)

    expect(isInvokedDirectly(pathToFileURL(script).href, ['node', script])).toBe(true)
  })
})

describe('a script started through a symlinked directory', () => {
  // The behaviour the helper exists for, on both runtimes the scripts run on: Node keeps argv[1]
  // as typed and gives import.meta.url the real path; Bun resolves both.
  it.each([
    ['Node', () => nodeRuntime().execPath],
    ['Bun', () => bunExecutable()],
  ])('runs its main on %s', (_runtime, executable) => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ow-direct-invocation-')))
    const link = path.join(root, 'fixtures')
    fs.symlinkSync(path.resolve('tests/fixtures/direct-invocation'), link, 'junction')

    const run = spawnSync(executable(), [path.join(link, 'print-invoked.ts')], {
      encoding: 'utf8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    })

    expect(run.stderr).toBe('')
    expect(run.stdout.trim()).toBe('true')
  })
})
