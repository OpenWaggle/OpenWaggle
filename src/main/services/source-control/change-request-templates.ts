import { match } from '@openwaggle/ts-match'
import type {
  ChangeRequestTemplate,
  ChangeRequestWritingConventions,
  SourceControlProviderId,
} from '@shared/types/change-request'
import { platformPath } from '../../platform/platform-services'
import {
  findContainedChild,
  listContainedDirectory,
  readContainedTextFile,
  resolveContainedRepositoryRoot,
  resolveContainedSubdirectory,
} from './change-request-template-files'
import { discoverWritingConventions } from './change-request-writing-conventions'

const MAX_TEMPLATE_COUNT = 20
const MAX_TEMPLATE_BYTES = 64 * 1_024
const MARKDOWN_EXTENSION = /\.md$/i
const DEFAULT_TEMPLATE_FILENAMES = ['pull_request_template.md', 'PULL_REQUEST_TEMPLATE.md'] as const

export interface DiscoveredChangeRequestConventions {
  readonly templates: readonly ChangeRequestTemplate[]
  readonly writingConventions?: ChangeRequestWritingConventions
}

/** Formats a template filename stem into a readable label (e.g. `bug_fix.md` -> `Bug fix`). */
function formatTemplateName(filename: string) {
  const stem = filename.replace(MARKDOWN_EXTENSION, '')
  if (/^(?:default|pull_request_template)$/i.test(stem)) return 'Default'
  const words = stem.replace(/[_-]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (words.length === 0) return stem
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

interface TemplateCollector {
  readonly templates: ChangeRequestTemplate[]
  readonly seenRealPaths: Set<string>
  readonly hasDefault: () => boolean
  readonly markDefault: () => void
}

function createCollector() {
  let defaultAssigned = false
  const collector: TemplateCollector = {
    templates: [],
    seenRealPaths: new Set<string>(),
    hasDefault: () => defaultAssigned,
    markDefault: () => {
      defaultAssigned = true
    },
  }
  return collector
}

async function addSingleTemplate(
  rootReal: string,
  segments: readonly string[],
  collector: TemplateCollector,
  markAsDefault: boolean,
) {
  if (collector.templates.length >= MAX_TEMPLATE_COUNT) return
  const path = platformPath()
  const dir =
    segments.length === 0 ? rootReal : await resolveContainedSubdirectory(rootReal, segments)
  if (dir === null) return
  const fileName = await findContainedChild(rootReal, dir, DEFAULT_TEMPLATE_FILENAMES)
  if (fileName === null) return
  const file = await readContainedTextFile(rootReal, path.join(dir, fileName), MAX_TEMPLATE_BYTES)
  if (file === null || collector.seenRealPaths.has(file.realPath)) return
  collector.seenRealPaths.add(file.realPath)
  const isDefault = markAsDefault && !collector.hasDefault()
  if (isDefault) collector.markDefault()
  const baseName = formatTemplateName(fileName)
  const locationSuffix = segments.length === 0 ? 'root' : segments.join('/')
  const name = collector.templates.some((existing) => existing.name === baseName)
    ? `${baseName} (${locationSuffix})`
    : baseName
  collector.templates.push({
    name,
    path: file.path,
    body: file.text,
    ...(isDefault ? { isDefault: true } : {}),
  })
}

async function addDirectoryTemplates(
  rootReal: string,
  segments: readonly string[],
  collector: TemplateCollector,
  prioritizeDefaultMd: boolean,
) {
  if (collector.templates.length >= MAX_TEMPLATE_COUNT) return
  const path = platformPath()
  const dir = await resolveContainedSubdirectory(rootReal, segments)
  if (dir === null) return
  const entries = (await listContainedDirectory(rootReal, dir))
    .filter((entry) => MARKDOWN_EXTENSION.test(entry))
    .toSorted((left, right) => {
      if (prioritizeDefaultMd) {
        const leftIsDefault = left.toLowerCase() === 'default.md'
        const rightIsDefault = right.toLowerCase() === 'default.md'
        if (leftIsDefault !== rightIsDefault) return leftIsDefault ? -1 : 1
      }
      return left.toLowerCase().localeCompare(right.toLowerCase())
    })

  const candidates = entries.slice(0, MAX_TEMPLATE_COUNT)
  const files = await Promise.all(
    candidates.map(async (entry) => ({
      entry,
      file: await readContainedTextFile(rootReal, path.join(dir, entry), MAX_TEMPLATE_BYTES),
    })),
  )

  for (const { entry, file } of files) {
    if (collector.templates.length >= MAX_TEMPLATE_COUNT) break
    if (file === null || collector.seenRealPaths.has(file.realPath)) continue
    collector.seenRealPaths.add(file.realPath)
    const isDefault =
      prioritizeDefaultMd && entry.toLowerCase() === 'default.md' && !collector.hasDefault()
    if (isDefault) collector.markDefault()
    collector.templates.push({
      name: formatTemplateName(entry),
      path: file.path,
      body: file.text,
      ...(isDefault ? { isDefault: true } : {}),
    })
  }
}

async function discoverGitHubTemplates(rootReal: string) {
  const collector = createCollector()
  await addSingleTemplate(rootReal, ['.github'], collector, true)
  await addSingleTemplate(rootReal, ['docs'], collector, true)
  await addSingleTemplate(rootReal, [], collector, true)
  await addDirectoryTemplates(rootReal, ['.github', 'PULL_REQUEST_TEMPLATE'], collector, false)
  return collector.templates
}

async function discoverGitLabTemplates(rootReal: string) {
  const collector = createCollector()
  await addDirectoryTemplates(rootReal, ['.gitlab', 'merge_request_templates'], collector, true)
  return collector.templates
}

async function discoverTanStackSourceTemplates(rootReal: string) {
  const sourceCollector = createCollector()
  await addSingleTemplate(rootReal, ['.source'], sourceCollector, true)
  await addDirectoryTemplates(
    rootReal,
    ['.source', 'PULL_REQUEST_TEMPLATE'],
    sourceCollector,
    false,
  )
  if (sourceCollector.templates.length > 0) return sourceCollector.templates

  // Per TanStack Source's `src` conventions, fall back to `.github/` templates when `.source/`
  // defines none.
  const fallbackCollector = createCollector()
  await addSingleTemplate(rootReal, ['.github'], fallbackCollector, true)
  await addDirectoryTemplates(
    rootReal,
    ['.github', 'PULL_REQUEST_TEMPLATE'],
    fallbackCollector,
    false,
  )
  return fallbackCollector.templates
}

function templatesForProvider(rootReal: string, provider: SourceControlProviderId | null) {
  return match(provider)
    .with('gitlab', () => discoverGitLabTemplates(rootReal))
    .with('tanstack-source', () => discoverTanStackSourceTemplates(rootReal))
    .with('github', null, () => discoverGitHubTemplates(rootReal))
    .exhaustive()
}

/**
 * Discovers repository-local PR/MR templates and writing conventions, strictly confined to the
 * repository root (no symlink escape) and bounded in file count and byte size.
 */
export async function discoverChangeRequestTemplatesAndConventions(
  repositoryRoot: string,
  provider: SourceControlProviderId | null,
) {
  const rootReal = await resolveContainedRepositoryRoot(repositoryRoot)
  if (rootReal === null) {
    const empty: DiscoveredChangeRequestConventions = { templates: [] }
    return empty
  }
  const [templates, writingConventions] = await Promise.all([
    templatesForProvider(rootReal, provider),
    discoverWritingConventions(rootReal),
  ])
  const result: DiscoveredChangeRequestConventions = {
    templates,
    ...(writingConventions === undefined ? {} : { writingConventions }),
  }
  return result
}

/** Finds a template by path, display name, or filename stem (case-insensitive). */
export function resolveChangeRequestTemplate(
  templates: readonly ChangeRequestTemplate[],
  selector: string,
) {
  const needle = selector.trim().toLowerCase()
  if (needle.length === 0) return null
  return (
    templates.find((template) => template.path.toLowerCase() === needle) ??
    templates.find((template) => template.name.toLowerCase() === needle) ??
    templates.find((template) => {
      const base = template.path.split('/').at(-1)?.toLowerCase() ?? ''
      return base === needle || base.replace(MARKDOWN_EXTENSION, '') === needle
    }) ??
    null
  )
}

/** Returns the default template to apply automatically when `body` is omitted, or null. */
export function defaultChangeRequestTemplate(templates: readonly ChangeRequestTemplate[]) {
  if (templates.length === 1) return templates[0] ?? null
  return templates.find((template) => template.isDefault === true) ?? null
}
