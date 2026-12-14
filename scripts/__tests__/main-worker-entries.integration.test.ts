import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { isObjectValue } from '@shared/utils/object-shape'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  attachmentParserWorkerFactory,
  runAttachmentParserWorker,
} from '../../src/main/utils/attachment-parser-worker'
import { packageFileOfModule } from '../main-bundle-lazy-modules'
import { assertOcrWorkerEntryStarts } from '../native-ocr-probe'
import {
  assertMainWorkerEntriesStart,
  assertParserWorkerEntryParses,
  PARSER_PROBE_FIXTURES,
} from '../native-parser-probe'
import {
  removeTesseractFixtures,
  tesseractFixture,
  tesseractFixtureRoot,
} from '../test-support/tesseract-install-fixture'
import { MAIN_LAZY_MODULE_DEFINE } from '../vite/main-lazy-module-define'
import { buildMainLazyModules, MAIN_LAZY_MODULES, packageOfModule } from '../vite/main-lazy-modules'
import {
  ANTHROPIC_LAZY_MODULE,
  AWS_SDK_LAZY_MODULE,
  LAZY_MODULE_UTILITY_PACKAGES,
  PI_AI_DEPENDENCY_ALIAS,
} from '../vite/anthropic-bedrock-lazy-modules'
import { PI_INTERACTIVE_LAZY_MODULE } from '../vite/pi-interactive-lazy-module'
import { PI_PROVIDER_APIS_LAZY_MODULE } from '../vite/pi-provider-apis-lazy-module'
import {
  ATTACHMENT_PARSER_WORKER_ENTRY,
  BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_ENTRY,
  buildMainWorkerEntry,
  MAIN_WORKER_ENTRIES,
  OCR_TESSERACT_WORKER_ENTRY,
} from '../vite/main-worker-entries'

/**
 * The main process's worker entries as the app build emits them (scripts/vite/main-worker-entries.ts),
 * started by path the way the app starts them. Built inside the checkout, as beside the main bundle,
 * so the installed parser packages resolve from it.
 */
let outDir = ''

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'main-worker-entries-'))
  for (const worker of MAIN_WORKER_ENTRIES) await buildMainWorkerEntry(worker, outDir)
  // The main directory of a build holds the lazy modules too, and the packaged probe requires them.
  // Built with the lazy modules' define and the aliases of Pi's dependencies, not the main build's
  // whole `define`, so a file here can differ in bytes from the app's. Each loads as the app's does.
  await buildMainLazyModules(MAIN_LAZY_MODULES, outDir, {
    define: MAIN_LAZY_MODULE_DEFINE,
    alias: PI_AI_DEPENDENCY_ALIAS,
  })
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

afterEach(removeTesseractFixtures)

function parse(kind: 'odt' | 'rtf', buffer: Buffer) {
  const entry = path.join(outDir, ATTACHMENT_PARSER_WORKER_ENTRY.fileName)
  return runAttachmentParserWorker(
    { kind, buffer },
    new AbortController().signal,
    attachmentParserWorkerFactory(entry),
  )
}

describe('the attachment parser worker entry', () => {
  it('parses in its own thread, loading the parser packages from where it is emitted', async () => {
    const JSZip = (await import('jszip')).default
    const archive = new JSZip()
    archive.file('content.xml', '<text:p>Worker parser</text:p>')
    const odt = await archive.generateAsync({ type: 'nodebuffer' })
    const workingDirectory = process.cwd()

    try {
      process.chdir(os.tmpdir())
      await expect(parse('odt', odt)).resolves.toBe('Worker parser')
      await expect(parse('rtf', Buffer.from('{\\rtf1\\ansi Hello\\par world}'))).resolves.toBe(
        'Hello\nworld',
      )
    } finally {
      process.chdir(workingDirectory)
    }
  })

  // What packaged-app:smoke runs from app.asar: a document per parser package, OCR's entry started,
  // a WAL checkpoint, a HEIC decode, each bound child script refusing an unbound directory, an
  // embedding request answered, each lazy module required, and the package-runner probe run by
  // plain Node.
  it("passes the packaged probe: every entry's packages load and work from the entries' directory", async () => {
    await assertMainWorkerEntriesStart({
      mainDirectory: outDir,
      parserFixtures: path.resolve(...PARSER_PROBE_FIXTURES),
      nodeExecutable: process.execPath,
    })
  }, 60_000)

  it('fails the packaged probe when a parser cannot read its document', async () => {
    const fixtures = path.join(outDir, 'broken-fixtures')
    await cp(path.resolve(...PARSER_PROBE_FIXTURES), fixtures, { recursive: true })
    await writeFile(path.join(fixtures, 'sample.pdf'), 'not a PDF')

    await expect(
      assertParserWorkerEntryParses(
        path.join(outDir, ATTACHMENT_PARSER_WORKER_ENTRY.fileName),
        fixtures,
      ),
    ).rejects.toThrow('the pdf probe expected')
  }, 60_000)

  it('answers a job it cannot trust with an error, not a parse', async () => {
    const worker = new Worker(path.join(outDir, ATTACHMENT_PARSER_WORKER_ENTRY.fileName), {
      workerData: { kind: 'exe', buffer: new Uint8Array([1]) },
    })
    const reply = await new Promise((resolve) => worker.once('message', resolve))
    await worker.terminate()

    expect(reply).toEqual({ ok: false, error: 'Attachment parser worker received an invalid job.' })
  })
})

/** The source modules a built lazy module file holds, read from its source map. */
async function sourcesHeld(fileName: string) {
  const map: unknown = JSON.parse(await readFile(path.join(outDir, `${fileName}.map`), 'utf8'))
  const sources: unknown = isObjectValue(map) ? Reflect.get(map, 'sources') : null
  const files: unknown[] = Array.isArray(sources) ? sources : []
  return files.flatMap((file) => (typeof file === 'string' ? [file] : []))
}

/** The packages whose modules a built lazy module file holds. */
async function packagesHeld(fileName: string) {
  const packages = (await sourcesHeld(fileName)).flatMap((file) => packageOfModule(file) ?? [])
  return [...new Set(packages)].toSorted()
}

// A module of Pi's in this file and in the main bundle would run twice in one process: two themes,
// two keybinding registries, two classes of one component.
describe('the Pi interactive lazy module', () => {
  it('holds the files of Pi its module owns, none the main bundle keeps, and its own package', async () => {
    const { fileName, owns, ownsFiles } = PI_INTERACTIVE_LAZY_MODULE
    if (ownsFiles === undefined) throw new Error(`${fileName} owns no file of Pi.`)
    const held = await sourcesHeld(fileName)
    const piFiles = held.flatMap((file) =>
      packageOfModule(file) === ownsFiles.package ? (packageFileOfModule(file) ?? []) : [],
    )

    expect(piFiles).toEqual(
      expect.arrayContaining(['dist/main.js', 'dist/modes/interactive/interactive-mode.js']),
    )
    expect(piFiles.filter((file) => !ownsFiles.files.includes(file))).toEqual([])
    expect(await packagesHeld(fileName)).toEqual([ownsFiles.package, ...owns].toSorted())
  })
})

// A module of pi-ai's in this file and in the main bundle would run twice in one process: two model
// registries, two classes of one event stream. The provider SDKs are the main bundle's stand-ins.
describe('the Pi provider APIs lazy module', () => {
  it('holds the files of pi-ai its module owns, none the main bundle keeps, and no other package', async () => {
    const { fileName, ownsFiles } = PI_PROVIDER_APIS_LAZY_MODULE
    if (ownsFiles === undefined) throw new Error(`${fileName} owns no file of pi-ai.`)
    const held = await sourcesHeld(fileName)
    const piAiFiles = held.flatMap((file) =>
      packageOfModule(file) === ownsFiles.package ? (packageFileOfModule(file) ?? []) : [],
    )

    expect(piAiFiles).toEqual(
      expect.arrayContaining(['dist/api/openai-completions.js', 'dist/api/google-interactions.js']),
    )
    expect(piAiFiles.filter((file) => !ownsFiles.files.includes(file))).toEqual([])
    expect(await packagesHeld(fileName)).toEqual([ownsFiles.package])
  })
})

// `check:main-bundle` fails when a main chunk holds a package a lazy module owns, so a package the
// file holds but the module does not own could come back into every process's startup unseen.
describe('the Anthropic and AWS SDK lazy modules', () => {
  it.each([ANTHROPIC_LAZY_MODULE, AWS_SDK_LAZY_MODULE])(
    '$fileName holds no package its module does not own, but small shared utilities',
    async ({ fileName, owns }) => {
      const held = await packagesHeld(fileName)
      const unowned = held.filter(
        (name) => !owns.includes(name) && !LAZY_MODULE_UTILITY_PACKAGES.includes(name),
      )

      expect(held).toContain(owns[0])
      expect(unowned).toEqual([])
    },
  )
})

describe('the OCR worker entry', () => {
  it('refuses a tesseract.js whose worker modules are not the ones it calls', async () => {
    // The fixture's worker modules export nothing, so the entry's checks fail where it loads them.
    const root = tesseractFixtureRoot(tesseractFixture({}))
    const entryDirectory = path.join(root, 'out')
    await buildMainWorkerEntry(OCR_TESSERACT_WORKER_ENTRY, entryDirectory)

    await expect(
      assertOcrWorkerEntryStarts(path.join(entryDirectory, OCR_TESSERACT_WORKER_ENTRY.fileName)),
    ).rejects.toThrow('is not what the OCR worker calls')
  }, 60_000)
})

describe('the element picker isolated-world script', () => {
  it('is one self-contained browser script that only installs the picker start function', async () => {
    const script = await readFile(
      path.join(outDir, BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_ENTRY.fileName),
      'utf8',
    )

    expect(script.startsWith('(function(){')).toBe(true)
    expect(script).not.toMatch(/\brequire\(|\bimport\(|^import |^export /mu)
    expect(script).toContain('globalThis.__openwaggleBrowserPreviewElementPickerStart=')
  })
})
