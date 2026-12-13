import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const warnings = vi.hoisted<{ calls: { message: string; data: unknown }[] }>(() => ({ calls: [] }))

vi.mock('../../logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../logger')>()
  return {
    ...original,
    createLogger: (namespace: string) => ({
      ...original.createLogger(namespace),
      warn: (message: string, data?: unknown) => {
        warnings.calls.push({ message, data })
      },
    }),
  }
})

const { NODE_MAIN_LAZY_MODULE_FILE_RUNTIME, requireMainLazyModuleFile } =
  await import('../main-lazy-module-file')

interface Greeter {
  readonly greet: (name: string) => string
}

function isGreeter(value: unknown): value is Greeter {
  return (
    typeof value === 'object' &&
    value !== null &&
    'greet' in value &&
    typeof value.greet === 'function'
  )
}

const GREETER = { name: 'greeter module', is: isGreeter }

/**
 * The default runtime on real files: every other test of a loader injects a fake one. The unit
 * tier runs on Bun, so this covers `createRequire` on a full path, not Node or Electron, which the
 * bundle smoke and the packaged probe run.
 */
describe("requiring a lazy module file with the runtime's own require", () => {
  let directory = ''

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openwaggle-lazy-module-'))
  })

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true })
    warnings.calls.length = 0
  })

  function write(fileName: string, source: string) {
    const file = path.join(directory, fileName)
    fs.writeFileSync(file, source)
    return file
  }

  it('loads a CommonJS file by its full path and returns its exports', () => {
    // Two files with the same source: the file's own name in the text shows which one answered.
    // Its full `__filename` may or may not be the real path, by runtime and by how the temporary
    // directory is linked.
    const source =
      'exports.greet = (name) => `hello ${name} from ${require("node:path").basename(__filename)}`\n'
    write('other.js', source)
    const file = write('greeter.js', source)

    const loaded = requireMainLazyModuleFile(file, GREETER, NODE_MAIN_LAZY_MODULE_FILE_RUNTIME)

    expect(loaded.greet('lazy')).toBe('hello lazy from greeter.js')
    expect(warnings.calls).toEqual([])
  })

  it('names the file and what it should be when the exports are something else', () => {
    const file = write('other.js', 'exports.other = 1\n')

    expect(() =>
      requireMainLazyModuleFile(file, GREETER, NODE_MAIN_LAZY_MODULE_FILE_RUNTIME),
    ).toThrow(`${file} is not the greeter module the main build emits.`)
    // Pi and the web search fork turn a failed load into a request's error or fall back silently.
    expect(warnings.calls).toEqual([
      {
        message: 'Could not load the greeter module',
        data: { file, error: `${file} is not the greeter module the main build emits.` },
      },
    ])
  })

  it('fails on a file that is not there, naming it', () => {
    const file = path.join(directory, 'missing.js')

    expect(() =>
      requireMainLazyModuleFile(file, GREETER, NODE_MAIN_LAZY_MODULE_FILE_RUNTIME),
    ).toThrow(file)
    expect(warnings.calls).toMatchObject([
      { message: 'Could not load the greeter module', data: { file } },
    ])
  })
})
