import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { validatePackageReleaseFiles } from '../package-release-validator'
import {
  validCiWorkflow,
  validWorkflow,
  writeMinimalPackageReleaseProject,
} from './package-release-validator.fixtures'

const temporaryDirectories: string[] = []

function replaceRequired(source: string, target: string, replacement: string) {
  expect(source).toContain(target)
  return source.replace(target, replacement)
}

async function temporaryProject(workflow = validWorkflow, ciWorkflow = validCiWorkflow) {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-package-release-'))
  temporaryDirectories.push(projectRoot)
  await writeMinimalPackageReleaseProject(projectRoot, workflow, '0.1.0', 'released', ciWorkflow)
  return projectRoot
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => fs.rm(directory, { force: true, recursive: true })),
  )
})

describe('package release Discord announcement validation', () => {
  it('accepts the announcement after promotion', async () => {
    const result = await validatePackageReleaseFiles(await temporaryProject())

    expect(result.violations).toEqual([])
    expect(validWorkflow).toContain('  announce:\n')
  })

  it.each([
    [
      'before promotion succeeds',
      "    if: ${{ always() && needs.publish.result == 'success' }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    environment: discord",
      '    if: ${{ always() }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    environment: discord',
    ],
    [
      'with a write permission',
      '    environment: discord\n    permissions:\n      contents: read',
      '    environment: discord\n    permissions:\n      contents: write',
    ],
    [
      'from the publish job',
      '          GH_TOKEN: ${{ github.token }}\n          RECOVERY_RELEASE_SHA',
      '          DISCORD_BOT_TOKEN: ${{ secrets.DISCORD_BOT_TOKEN }}\n          GH_TOKEN: ${{ github.token }}\n          RECOVERY_RELEASE_SHA',
    ],
  ])('rejects a Discord announcement %s', async (_name, target, replacement) => {
    const invalidWorkflow = replaceRequired(validWorkflow, target, replacement)
    const result = await validatePackageReleaseFiles(await temporaryProject(invalidWorkflow))

    expect(result.violations).toContain(
      '.github/workflows/package-release.yml must match its exact fail-closed AST contract.',
    )
    expect(result.violations.some((violation) => violation.includes('Discord'))).toBe(true)
  })
})
