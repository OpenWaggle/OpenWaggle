import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { topLevelRequires } from '../main-bundle-requires'
import { probeStartupExternals, startupExternalFailures } from '../main-bundle-startup-externals'

/**
 * R6 P3-4: `check:main-bundle` must catch a package that loads at startup even though its
 * `require()` sits in a function, as Rolldown's lazy stand-ins do when an initializer that runs at
 * startup calls them. Child processes: integration tier.
 */
const FIXTURES = path.join(import.meta.dirname, '../../tests/fixtures/main-bundle-startup')

/** A stand-in main bundle from tests/fixtures/main-bundle-startup. */
function bundle(name: string) {
  return path.join(FIXTURES, name)
}

describe('main bundle startup externals', () => {
  it('reports a package an initializer that runs at startup loads, which the static check misses', async () => {
    const file = bundle('lazy-at-startup.cts')
    expect(topLevelRequires(await readFile(file, 'utf8'))).toEqual(['electron'])

    const [result] = probeStartupExternals(file, [['host', 'start']])
    expect(result?.loaded).toEqual(['electron', 'sharp'])
    expect(startupExternalFailures(result ? [result] : [])).toEqual([
      expect.stringContaining('`openwaggle host start` loads sharp while the main bundle starts'),
    ])
  })

  it('accepts a package whose initializer runs only on use, and passes the argument vector', async () => {
    const file = bundle('lazy-on-use.cts')
    const results = probeStartupExternals(file, [['--version']])
    expect(results).toEqual([{ argv: ['--version'], loaded: ['electron'], files: [], error: null }])
    expect(startupExternalFailures(results)).toEqual([])
  })

  // A lazy module's loader that ran at startup would load megabytes no process needs then, and
  // require nothing but built-ins, so only the files it requires beside the bundle show it.
  it('reports the files beside the bundle it requires while it starts', () => {
    const results = probeStartupExternals(bundle('lazy-module-at-startup.cts'), [['--version']])

    expect(results).toEqual([
      { argv: ['--version'], loaded: ['electron'], files: ['lazy-module.cts'], error: null },
    ])
  })

  // A load that queues its work, as an `await import()` does, finishes it after the probe exits
  // unless the probe waits; the server CLI probe waits one macrotask (main-bundle-server-cli-probe.ts).
  it('sees what the bundle does in the macrotask after it loads only when asked to settle', () => {
    const file = bundle('after-first-tick.cts')

    expect(probeStartupExternals(file, [['--version']])).toEqual([
      { argv: ['--version'], loaded: ['electron'], files: [], error: null },
    ])
    expect(
      probeStartupExternals(file, [['--version']], { settle: true, packagedArguments: true }),
    ).toEqual([{ argv: ['--version'], loaded: ['electron', 'sharp'], files: [], error: null }])
  })

  it('reports what the bundle throws after it loads, with the arguments a script run gets', () => {
    const [result] = probeStartupExternals(bundle('after-first-tick.cts'), [['--version']], {
      settle: true,
    })

    expect(result?.error).toContain('after-first-tick.cts --version')
  })

  it('fails a start the stubs could not complete, since it may hide later loads', async () => {
    const file = bundle('throws.cts')
    const failures = startupExternalFailures(probeStartupExternals(file, [['run', 'probe']]))
    expect(failures).toEqual([
      expect.stringContaining('`openwaggle run probe` threw while the main bundle started'),
    ])
  })
})
