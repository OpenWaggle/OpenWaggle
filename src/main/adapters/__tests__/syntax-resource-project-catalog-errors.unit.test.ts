import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SyntaxResourceCatalog } from '@shared/types/syntax-resources'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readProjectSyntaxCatalog,
  type SyntaxSourceParser,
} from '../syntax-resource-project-catalog'
import { SyntaxSourceValidationError } from '../syntax-source-errors'
import { parseSyntaxThemeSource } from '../syntax-theme-import'

const EMPTY_CATALOG = {
  themes: [],
  languages: [],
  appearances: [],
} satisfies SyntaxResourceCatalog

describe('project syntax parser errors', () => {
  let projectPath = ''

  beforeEach(async () => {
    projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-project-syntax-errors-'))
    await fs.mkdir(path.join(projectPath, '.openwaggle', 'themes'), { recursive: true })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.rm(projectPath, { recursive: true, force: true })
  })

  it('continues after a tagged malformed resource', async () => {
    await Promise.all([
      fs.writeFile(path.join(projectPath, '.openwaggle', 'themes', 'malformed.json'), '{'),
      fs.writeFile(path.join(projectPath, '.openwaggle', 'themes', 'valid.json'), '{}'),
    ])
    let calls = 0
    const parseSource: SyntaxSourceParser = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new SyntaxSourceValidationError('Malformed syntax resource')
      return EMPTY_CATALOG
    })

    await expect(readProjectSyntaxCatalog(projectPath, parseSource)).resolves.toEqual(EMPTY_CATALOG)
    expect(parseSource).toHaveBeenCalledTimes(2)
  })

  it.each(['EACCES', 'EIO', 'ENOENT'])(
    'propagates parser filesystem errors with code %s',
    async (code) => {
      await fs.writeFile(path.join(projectPath, '.openwaggle', 'themes', 'resource.json'), '{}')
      const operationalError = new Error(`Filesystem operation failed with ${code}`)
      Object.defineProperty(operationalError, 'code', { value: code })
      const parseSource: SyntaxSourceParser = vi.fn(async () => {
        throw operationalError
      })

      await expect(readProjectSyntaxCatalog(projectPath, parseSource)).rejects.toBe(
        operationalError,
      )
    },
  )

  // Regression: FileSystem fails with a PlatformError, which has no Node `code`, so a project
  // extension missing a declared theme read as a malformed source and the catalog skipped it.
  it('stops on a file system failure inside a project extension', async () => {
    const extension = path.join(projectPath, '.openwaggle', 'themes', 'extension')
    await fs.mkdir(extension)
    await fs.writeFile(
      path.join(extension, 'package.json'),
      JSON.stringify({
        name: 'missing-theme',
        contributes: { themes: [{ label: 'Missing', path: './themes/missing.json' }] },
      }),
    )

    const failure = await readProjectSyntaxCatalog(projectPath, parseSyntaxThemeSource).catch(
      (error: unknown) => error,
    )

    expect(failure).toMatchObject({ reason: { _tag: 'NotFound' } })
    expect(failure).not.toBeInstanceOf(SyntaxSourceValidationError)
  })
})
