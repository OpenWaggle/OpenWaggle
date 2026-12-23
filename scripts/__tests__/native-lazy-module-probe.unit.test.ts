import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAIN_LAZY_MODULE_FILES } from '../main-bundle-lazy-modules'
import { assertMainLazyModulesLoad, LAZY_MODULE_PROBE_EXPORTS } from '../native-lazy-module-probe'
import { WORKER_ENTRY_PROBE_STAGES } from '../native-parser-probe'

describe('the packaged probe of the main lazy modules', () => {
  let mainDirectory = ''

  beforeEach(() => {
    mainDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'openwaggle-lazy-module-probe-'))
  })

  afterEach(() => {
    fs.rmSync(mainDirectory, { recursive: true, force: true })
  })

  /** `exports.a = { b: () => 1 }` for `a.b`: the function the probe reads, on its path. */
  function exportSource(exportName: string) {
    const [head = '', ...members] = exportName.split('.')
    const value = members.reduceRight((inner, key) => `{ ${key}: ${inner} }`, '() => 1')
    return `exports.${head} = ${value}\n`
  }

  function emitAll() {
    for (const { fileName, exportName } of LAZY_MODULE_PROBE_EXPORTS) {
      fs.writeFileSync(path.join(mainDirectory, fileName), exportSource(exportName))
    }
  }

  it('covers every lazy module the main build emits', () => {
    expect(LAZY_MODULE_PROBE_EXPORTS.map((module) => module.fileName).toSorted()).toEqual(
      [...MAIN_LAZY_MODULE_FILES].toSorted(),
    )
  })

  it('runs as a stage of the packaged probe, so a packaged app loads them from app.asar', () => {
    expect(WORKER_ENTRY_PROBE_STAGES.map((stage) => stage.name)).toContain(
      'main lazy modules, each required from the main directory',
    )
  })

  it('passes when each file loads and exposes the function the main bundle reads', () => {
    emitAll()

    expect(() => assertMainLazyModulesLoad(mainDirectory)).not.toThrow()
  })

  it('fails on a file that is not there, naming it', () => {
    emitAll()
    const [first] = LAZY_MODULE_PROBE_EXPORTS
    fs.rmSync(path.join(mainDirectory, first.fileName))

    expect(() => assertMainLazyModulesLoad(mainDirectory)).toThrow(
      `Main lazy module ${path.join(mainDirectory, first.fileName)} did not load`,
    )
  })

  it('fails on a file that throws while it loads, with the reason', () => {
    emitAll()
    const [, last] = LAZY_MODULE_PROBE_EXPORTS
    fs.writeFileSync(path.join(mainDirectory, last.fileName), 'throw new Error("truncated file")\n')

    expect(() => assertMainLazyModulesLoad(mainDirectory)).toThrow(
      `Main lazy module ${path.join(mainDirectory, last.fileName)} did not load: truncated file`,
    )
  })

  // The highlight.js file exports the core as an object (`core.highlight`).
  it('fails on a file whose exported object lacks the function, naming its path', () => {
    emitAll()
    const highlight = LAZY_MODULE_PROBE_EXPORTS.find(({ exportName }) => exportName.includes('.'))
    if (highlight === undefined) throw new Error('no probe export reads a member')
    fs.writeFileSync(path.join(mainDirectory, highlight.fileName), 'exports.core = {}\n')

    expect(() => assertMainLazyModulesLoad(mainDirectory)).toThrow(
      `Main lazy module ${path.join(mainDirectory, highlight.fileName)} has no ${highlight.exportName} function.`,
    )
  })

  it('fails on a file without the function its loader reads, naming the function', () => {
    emitAll()
    const [first] = LAZY_MODULE_PROBE_EXPORTS
    fs.writeFileSync(path.join(mainDirectory, first.fileName), 'exports.other = () => 1\n')

    expect(() => assertMainLazyModulesLoad(mainDirectory)).toThrow(
      `Main lazy module ${path.join(mainDirectory, first.fileName)} has no ${first.exportName} function.`,
    )
  })
})
