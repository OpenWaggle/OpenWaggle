import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import type { ExtensionContributions } from '@shared/schemas/extensions'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installExtensionQaFixture } from '../../../../../scripts/extension-qa-fixtures'
import { getContentHashRelativePaths, getManifestContentHashInput } from '../content-hash-input'
import { discoverExtensionPackages } from '../discovery'

const GITHUB_ISSUES_EXTENSION_ID = 'openwaggle-github-issues-overview'
const piPackageManifestSchema = Schema.Struct({
  pi: Schema.Struct({
    extensions: Schema.Array(Schema.String),
  }),
})

/** Settings, two side panels, a dialog and the five agent-loop renderers. */
const FEDERATED_MODULE_ENTRY_COUNT = 9

let tmpRoot = ''

async function installGithubIssuesFixture(projectPath: string) {
  await installExtensionQaFixture(
    GITHUB_ISSUES_EXTENSION_ID,
    path.join(
      projectPath,
      ...OPENWAGGLE_EXTENSION.PROJECT_ROOT_SEGMENTS,
      GITHUB_ISSUES_EXTENSION_ID,
    ),
  )
}

function expectGithubFixtureContributions(contributions: ExtensionContributions) {
  expect(contributions.settingsSections).toHaveLength(1)
  expect(contributions.sidePanels).toHaveLength(2)
  expect(contributions.transcriptRenderers).toHaveLength(1)
  expect(contributions.toolRenderers).toHaveLength(1)
  expect(contributions.customMessageRenderers).toHaveLength(1)
  expect(contributions.interactionRenderers).toHaveLength(1)
  expect(contributions.statusWidgets).toHaveLength(1)
}

async function readPackageManifest(packagePath: string) {
  const rawPackageJson = await fs.readFile(path.join(packagePath, 'package.json'), 'utf-8')
  const parsedPackageJson = parseJsonUnknown(rawPackageJson)
  const decodedPackageJson = safeDecodeUnknown(piPackageManifestSchema, parsedPackageJson)
  if (!decodedPackageJson.success) {
    throw new Error('Expected GitHub Issues fixture package.json to declare pi.extensions.')
  }
  return decodedPackageJson.data
}

async function copyFiles(fromPath: string, toPath: string, relativePaths: readonly string[]) {
  for (const relativePath of relativePaths) {
    await fs.mkdir(path.dirname(path.join(toPath, relativePath)), { recursive: true })
    await fs.copyFile(path.join(fromPath, relativePath), path.join(toPath, relativePath))
  }
}

function isExtensionFactory(
  value: unknown,
): value is { readonly default: (pi: { readonly registerTool: (tool: unknown) => void }) => void } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'default' in value &&
    typeof value.default === 'function'
  )
}

/** The tools a Pi extension entry registers when Pi calls its default export. */
async function registeredToolNames(entryPath: string) {
  const entry: unknown = await import(pathToFileURL(entryPath).href)
  if (!isExtensionFactory(entry)) {
    throw new Error(`Pi extension entry ${entryPath} must export a default extension factory.`)
  }
  const names: unknown[] = []
  entry.default({
    registerTool: (tool) => {
      names.push(typeof tool === 'object' && tool !== null && 'name' in tool ? tool.name : null)
    },
  })
  return names
}

describe('GitHub Issues Overview extension fixture', () => {
  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-github-issues-fixture-'))
  })

  afterEach(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('discovers settings, side panel, and agent-loop contributions without diagnostics', async () => {
    const projectPath = path.join(tmpRoot, 'project')
    await installGithubIssuesFixture(projectPath)

    const packages = await discoverExtensionPackages({
      projectPath,
      hostSdkVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
    })
    const extensionPackage = packages.at(0)
    if (!extensionPackage) {
      throw new Error('Expected GitHub Issues Overview fixture package.')
    }

    expect(packages).toHaveLength(1)
    expect(extensionPackage.id).toBe(GITHUB_ISSUES_EXTENSION_ID)
    expect(extensionPackage.manifest?.name).toBe('GitHub Issues Overview')
    const contributions = extensionPackage.manifest?.contributions
    if (!contributions) {
      throw new Error('Expected GitHub Issues Overview fixture contributions.')
    }
    expectGithubFixtureContributions(contributions)
    expect(extensionPackage.manifest.sourceFiles).toContain('package.json')
    expect(extensionPackage.manifest.builtArtifacts).toContain('package.json')
    expect(extensionPackage.manifest?.pi?.resourceRoots).toBeUndefined()
    expect(extensionPackage.contentHash).toHaveLength(OPENWAGGLE_EXTENSION.HASH.HEX_LENGTH)
    expect(extensionPackage.diagnostics).toEqual([])
  })

  it('builds each federated module entry into JavaScript that imports its modules by path', async () => {
    const projectPath = path.join(tmpRoot, 'project')
    await installGithubIssuesFixture(projectPath)
    const [extensionPackage] = await discoverExtensionPackages({
      projectPath,
      hostSdkVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
    })
    if (!extensionPackage?.manifest) {
      throw new Error('Expected the installed GitHub Issues Overview fixture manifest.')
    }
    const entries = Object.values(extensionPackage.manifest.contributions ?? {})
      .flatMap<unknown>((family) => family ?? [])
      .flatMap((contribution) =>
        typeof contribution === 'object' &&
        contribution !== null &&
        'entry' in contribution &&
        typeof contribution.entry === 'string'
          ? [contribution.entry]
          : [],
      )

    expect(entries).toHaveLength(FEDERATED_MODULE_ENTRY_COUNT)
    for (const entry of entries) {
      const built: unknown = await import(
        pathToFileURL(path.join(extensionPackage.packagePath, entry)).href
      )
      expect(built, entry).toHaveProperty('mount', expect.any(Function))
    }
  })

  // Regression: the Pi entry imported src/github-api.ts, a source file outside builtArtifacts,
  // so a copy holding only the hashed files could not load it.
  it('loads its Pi extension entries from only the files the content hash covers', async () => {
    const projectPath = path.join(tmpRoot, 'project')
    await installGithubIssuesFixture(projectPath)
    const [extensionPackage] = await discoverExtensionPackages({
      projectPath,
      hostSdkVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
    })
    if (!extensionPackage?.manifest) {
      throw new Error('Expected the installed GitHub Issues Overview fixture manifest.')
    }
    const keptFiles = getContentHashRelativePaths(
      getManifestContentHashInput(extensionPackage.manifest),
    )
    const keptPath = path.join(tmpRoot, 'kept', GITHUB_ISSUES_EXTENSION_ID)
    await copyFiles(extensionPackage.packagePath, keptPath, keptFiles)

    const piExtensions = (await readPackageManifest(keptPath)).pi.extensions
    expect(piExtensions).toEqual(['pi/extensions/github-issues-tool.ts'])
    for (const extensionPath of piExtensions) {
      expect(keptFiles).toContain(extensionPath)
      const toolNames = await registeredToolNames(path.join(keptPath, extensionPath))
      expect(toolNames).toEqual(['openwaggle.github.listIssues'])
    }
  })
})
