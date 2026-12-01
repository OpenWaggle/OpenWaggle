import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { describe, expect, it, vi } from 'vitest'
import { runAttachmentParserWorker } from '../attachment-parser-worker'

describe('attachment parser worker', () => {
  it('ships every dynamically resolved parser as a production dependency', () => {
    const packageSource = fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')
    const dependenciesStart = packageSource.indexOf('"dependencies"')
    const developmentDependenciesStart = packageSource.indexOf('"devDependencies"')

    for (const packageName of ['jszip', 'mammoth', 'sharp', 'tesseract.js', 'unpdf']) {
      const dependencyPosition = packageSource.indexOf(`"${packageName}"`, dependenciesStart)
      expect(dependencyPosition).toBeGreaterThan(dependenciesStart)
      expect(dependencyPosition).toBeLessThan(developmentDependenciesStart)
    }
  })

  // #497: packaging ships only the tesseract.js-core builds ocr-tesseract-worker.ts's entry loads,
  // and scripts/__tests__/packaged-ocr-core.integration.test.ts runs that entry against them.
  it('starts tesseract.js with the OCR worker entry packaging is checked against', async () => {
    vi.resetModules()
    const sources: string[] = []
    const workerData: unknown[] = []
    vi.doMock('node:worker_threads', () => ({
      Worker: class {
        constructor(source: string, options: { readonly workerData: unknown }) {
          sources.push(source)
          workerData.push(options.workerData)
        }
        once() {
          return this
        }
        off() {
          return this
        }
        terminate() {
          return Promise.resolve(0)
        }
      },
    }))
    try {
      const parser = await import('../attachment-parser-worker')
      const { OCR_ENGINE_MODE, ocrTesseractWorkerUrl } = await import('../ocr-tesseract-worker')
      const controller = new AbortController()
      const parsing = parser.runAttachmentParserWorker(
        { kind: 'image', buffer: Buffer.from('png') },
        controller.signal,
      )
      controller.abort()
      await parsing.catch(() => undefined)

      expect(sources[0]).toContain(
        `createWorker('eng', ${OCR_ENGINE_MODE}, {\n      workerPath: new URL(workerData.moduleUrls.tesseractWorker),`,
      )
      const tesseractEntry = pathToFileURL(createRequire(import.meta.url).resolve('tesseract.js'))
      expect(workerData[0]).toMatchObject({
        moduleUrls: { tesseractWorker: ocrTesseractWorkerUrl(tesseractEntry.href) },
      })
    } finally {
      vi.doUnmock('node:worker_threads')
      vi.resetModules()
    }
  })

  it('resolves the parser modules on the first parse, not when the module loads', async () => {
    vi.resetModules()
    const createRequire = vi.fn()
    vi.doMock('node:module', async (importOriginal) => {
      const original = await importOriginal<typeof import('node:module')>()
      createRequire.mockImplementation(original.createRequire)
      // The parser module imports only createRequire from node:module.
      return { createRequire }
    })
    try {
      const parser = await import('../attachment-parser-worker')
      expect(createRequire).not.toHaveBeenCalled()
      for (let parse = 0; parse < 2; parse += 1) {
        const controller = new AbortController()
        const parsing = parser.runAttachmentParserWorker(
          { kind: 'pdf', buffer: Buffer.from('not-a-pdf') },
          controller.signal,
        )
        controller.abort()
        await expect(parsing).rejects.toThrow('exceeded')
      }
      expect(createRequire).toHaveBeenCalledTimes(1)
    } finally {
      vi.doUnmock('node:module')
      vi.resetModules()
    }
  })

  it('terminates through the abort boundary before parser work can outlive its slot', async () => {
    const controller = new AbortController()
    const parsing = runAttachmentParserWorker(
      { kind: 'pdf', buffer: Buffer.from('not-a-pdf') },
      controller.signal,
    )

    controller.abort()

    await expect(parsing).rejects.toThrow('exceeded')
  })

  it('resolves parser dependencies independently of the process working directory', async () => {
    const JSZip = (await import('jszip')).default
    const archive = new JSZip()
    archive.file('content.xml', '<text:p>Worker parser</text:p>')
    const buffer = await archive.generateAsync({ type: 'nodebuffer' })
    const previousWorkingDirectory = process.cwd()

    try {
      process.chdir(os.tmpdir())
      await expect(
        runAttachmentParserWorker({ kind: 'odt', buffer }, new AbortController().signal),
      ).resolves.toBe('Worker parser')
    } finally {
      process.chdir(previousWorkingDirectory)
    }
  })

  it('normalizes and bounds expanded parser output before crossing the worker boundary', async () => {
    const JSZip = (await import('jszip')).default
    const archive = new JSZip()
    archive.file(
      'content.xml',
      `<text:p>${'expanded &amp; content '.repeat(ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS)}</text:p>`,
    )
    const buffer = await archive.generateAsync({ type: 'nodebuffer' })

    const result = await runAttachmentParserWorker(
      { kind: 'odt', buffer },
      new AbortController().signal,
    )

    expect(result.length).toBeLessThanOrEqual(ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS)
    expect(result).toContain('expanded & content')
    expect(result.endsWith('...[truncated]')).toBe(true)
  })

  it('extracts RTF inside the parser worker', async () => {
    await expect(
      runAttachmentParserWorker(
        { kind: 'rtf', buffer: Buffer.from('{\\rtf1\\ansi Hello\\par world}') },
        new AbortController().signal,
      ),
    ).resolves.toBe('Hello\nworld')
  })
})
