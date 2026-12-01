import fs from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { OCR_CHECKED_TESSERACT_RELEASES } from '../ocr-tesseract-worker'

const requireFromHere = createRequire(import.meta.url)

function installedVersion(packageJsonPath: string) {
  const manifest: { readonly version: string } = JSON.parse(
    fs.readFileSync(packageJsonPath, 'utf8'),
  )
  return manifest.version
}

describe('the OCR worker entry', () => {
  // The entry stands in for tesseract.js's own Node worker (#497). A tesseract.js or
  // tesseract.js-core release can change what it copies or the core names it loads, so a move
  // needs the entry re-checked before this constant follows it.
  it('was checked against the installed tesseract.js and tesseract.js-core releases', () => {
    const tesseractManifest = requireFromHere.resolve('tesseract.js/package.json')
    const coreManifest = createRequire(tesseractManifest).resolve('tesseract.js-core/package.json')

    expect({
      'tesseract.js': installedVersion(tesseractManifest),
      'tesseract.js-core': installedVersion(coreManifest),
    }).toEqual(OCR_CHECKED_TESSERACT_RELEASES)
  })
})
