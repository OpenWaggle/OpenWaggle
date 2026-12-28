import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadPiInteractiveModule } from '../pi-interactive-module'
import type { PiInteractivePeers } from '../pi-interactive-module-contract'
import { PI_INTERACTIVE_MODULE_FILE_NAME } from '../../../../utils/main-lazy-module-file-names'
import { piInteractivePeer, providePiInteractivePeers } from '../pi-interactive-module-peers'

const EMITTED_FILE = '/app/out/main/pi-interactive-module.js'
const EXPORTS = { main: () => undefined }
const PEERS: PiInteractivePeers = { chalk: () => ({ level: 3 }) }

function runtime(overrides: Partial<MainLazyModuleFileRuntime> & { exports?: unknown } = {}) {
  const deferred: (() => void)[] = []
  const handed: PiInteractivePeers[] = []
  const exports = overrides.exports ?? {
    loadPiInteractive: (peers: PiInteractivePeers) => {
      handed.push(peers)
      return EXPORTS
    },
  }
  const requireFile = vi.fn(overrides.requireFile ?? (() => exports))
  const flushCompileCache = vi.fn(overrides.flushCompileCache ?? (() => undefined))
  return {
    deferred,
    handed,
    requireFile,
    flushCompileCache,
    runtime: {
      requireFile,
      flushCompileCache,
      defer: (work: () => void) => {
        deferred.push(work)
      },
    } satisfies MainLazyModuleFileRuntime,
  }
}

describe('loading the emitted Pi interactive module', () => {
  it("requires the file beside the main bundle and returns the exports of Pi's index it holds", () => {
    const node = runtime()

    expect(loadPiInteractiveModule(undefined, node.runtime)).toBe(EXPORTS)

    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(PI_INTERACTIVE_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // The file bundles none of the modules it shares with the main bundle.
  it('hands the file the modules of the main bundle it imports', () => {
    const node = runtime()

    loadPiInteractiveModule(EMITTED_FILE, node.runtime, PEERS)

    expect(node.handed).toEqual([PEERS])
  })

  // Read from source, as here, Pi's index exports everything: there is nothing to hand over.
  it('has no module to hand over outside a built app', () => {
    const node = runtime()

    loadPiInteractiveModule(EMITTED_FILE, node.runtime)

    expect(node.handed).toEqual([{}])
  })

  // A Session Host is killed, never exits: without this write it would compile the file on every start.
  it('writes the compile cache after the load, off the path of the extension that asked', () => {
    const node = runtime()

    loadPiInteractiveModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })

  it('refuses a file that is not the module the build emits', () => {
    const node = runtime({ exports: { main: () => undefined } })

    expect(() => loadPiInteractiveModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the Pi interactive module`,
    )
    expect(node.deferred).toEqual([])
  })

  it('reports a file the build did not emit', () => {
    const node = runtime({
      requireFile: () => {
        throw new Error(`Cannot find module '${EMITTED_FILE}'`)
      },
    })

    expect(() => loadPiInteractiveModule(EMITTED_FILE, node.runtime)).toThrow('Cannot find module')
  })
})

describe('the shared modules inside the emitted file', () => {
  it('gives each import the module the main bundle handed over, read when it is asked for', () => {
    const chalk = vi.fn(() => ({ level: 3 }))

    expect(() => piInteractivePeer('chalk')).toThrow(
      'The Pi interactive module imports chalk, which the main bundle did not hand it.',
    )
    providePiInteractivePeers({ chalk })
    expect(chalk).not.toHaveBeenCalled()

    expect(piInteractivePeer('chalk')).toEqual({ level: 3 })
    expect(chalk).toHaveBeenCalledOnce()
  })

  // The two builds read one plan; a module only one of them lists must fail where it is imported.
  it('fails for a module the main bundle did not hand over', () => {
    providePiInteractivePeers({ chalk: () => ({}) })

    expect(() => piInteractivePeer('semver')).toThrow(
      'The Pi interactive module imports semver, which the main bundle did not hand it.',
    )
  })
})
