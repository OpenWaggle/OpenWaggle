import type {
  AgentDefinitionCatalogItem,
  AgentDefinitionScope,
} from '@shared/types/agent-definition'
import { allInOrder } from '@shared/utils/all-in-order'
import { readBoundAgentDefinitionSources } from './agent-definition-bound-catalog-reader'
import {
  extractAgentDefinitionDeclaredName,
  parseAgentDefinition,
  resolvedAgentDefinitionSnapshot,
} from './agent-definition-parser'
import { sha256 } from '../adapters/platform/hashing'
import { platformPath } from '../platform/platform-services'
import { homeDirectory } from '../adapters/platform/platform-info'

interface DefinitionRoot {
  readonly scope: AgentDefinitionScope
  readonly root: string
  readonly directory: string
}

function appWideRoot(userHome: string) {
  const path = platformPath()
  return {
    scope: 'user',
    root: userHome,
    directory: path.join(userHome, '.openwaggle', 'agents'),
  } satisfies DefinitionRoot
}

function roots(projectPath: string, userHome: string) {
  const path = platformPath()
  return [
    {
      scope: 'project',
      root: projectPath,
      directory: path.join(projectPath, '.openwaggle', 'agents'),
    },
    {
      scope: 'portable-project',
      root: projectPath,
      directory: path.join(projectPath, '.agents', 'agents'),
    },
    appWideRoot(userHome),
  ] satisfies readonly DefinitionRoot[]
}

async function loadRoot(root: DefinitionRoot) {
  const path = platformPath()
  const items = await Promise.all(
    (await readBoundAgentDefinitionSources(root)).map(async (source) => {
      const sourcePath = path.join(root.directory, source.name)
      const fallbackName = path.basename(sourcePath, path.extname(sourcePath))
      try {
        const markdown = source.markdown
        const definition = parseAgentDefinition(markdown)
        return {
          name: definition.name,
          description: definition.description,
          scope: root.scope,
          sourcePath,
          contentDigest: sha256(markdown, 'hex'),
          definition,
        } satisfies AgentDefinitionCatalogItem
      } catch (error) {
        return {
          name: extractAgentDefinitionDeclaredName(source.markdown) ?? fallbackName,
          description: 'Invalid Agent definition',
          scope: root.scope,
          sourcePath,
          loadError: error instanceof Error ? error.message : String(error),
        } satisfies AgentDefinitionCatalogItem
      }
    }),
  )
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1)
  const result: AgentDefinitionCatalogItem[] = items.map((item) => {
    if ((counts.get(item.name) ?? 0) <= 1) return item
    const { definition: _definition, ...rest } = item
    return { ...rest, loadError: `Duplicate Agent definition name ${item.name}.` }
  })
  return result
}

export async function listAgentDefinitions(input: {
  readonly projectPath: string
  readonly userHome?: string
}) {
  const selected = new Map<string, AgentDefinitionCatalogItem>()
  for (const root of roots(input.projectPath, input.userHome ?? homeDirectory())) {
    for (const item of await loadRoot(root)) {
      if (!selected.has(item.name)) selected.set(item.name, item)
    }
  }
  return [...selected.values()].sort((left, right) => left.name.localeCompare(right.name))
}

/** The app-wide Agent definitions: the only ones a Chat made with no folder of its own yet sees. */
export function listAppWideAgentDefinitions(input: { readonly userHome?: string } = {}) {
  return loadRoot(appWideRoot(input.userHome ?? homeDirectory()))
}

export async function listAllAgentDefinitions(input: {
  readonly projectPath: string
  readonly userHome?: string
}) {
  // Every root loads at once; a failure is the first root's in order, as when loaded in turn.
  const loaded = await allInOrder(
    roots(input.projectPath, input.userHome ?? homeDirectory()).map(loadRoot),
  )
  return loaded
    .flat()
    .sort(
      (left, right) => left.name.localeCompare(right.name) || left.scope.localeCompare(right.scope),
    )
}

export async function resolveAgentDefinition(input: {
  readonly projectPath: string
  readonly name: string
  readonly scope?: AgentDefinitionScope
  readonly userHome?: string
}) {
  const items = input.scope
    ? await listAllAgentDefinitions(input)
    : await listAgentDefinitions(input)
  const item = items.find(
    (candidate) =>
      candidate.name === input.name && (!input.scope || candidate.scope === input.scope),
  )
  if (!item) throw new Error(`Agent definition ${JSON.stringify(input.name)} was not found.`)
  if (item.loadError || !item.definition) {
    throw new Error(
      `Agent definition ${JSON.stringify(input.name)} is invalid: ${item.loadError ?? 'unknown error'}`,
    )
  }
  return resolvedAgentDefinitionSnapshot(item.definition, item.scope, item.sourcePath)
}

export async function searchAgentDefinitions(input: {
  readonly projectPath: string
  readonly query: string
  readonly userHome?: string
}) {
  const query = input.query.trim().toLocaleLowerCase()
  if (!query) return []
  return (await listAgentDefinitions(input)).filter((item) =>
    `${item.name}\n${item.description}`.toLocaleLowerCase().includes(query),
  )
}

/** Re-read the selected catalog entry through the bounded, symlink-safe reader. */
export async function previewAgentDefinition(input: {
  readonly projectPath: string
  readonly name: string
  readonly userHome?: string
}) {
  const path = platformPath()
  const item = (await listAgentDefinitions(input)).find(
    (candidate) => candidate.name === input.name,
  )
  if (!item) throw new Error(`Agent definition ${JSON.stringify(input.name)} was not found.`)
  const root = roots(input.projectPath, input.userHome ?? homeDirectory()).find(
    (candidate) => candidate.scope === item.scope,
  )
  if (!root) throw new Error('Agent definition scope is unavailable.')
  const source = (await readBoundAgentDefinitionSources(root)).find(
    (candidate) => path.join(root.directory, candidate.name) === item.sourcePath,
  )
  if (!source) {
    throw new Error('Agent definition changed while loading its preview. Refresh the list.')
  }
  if (item.contentDigest && sha256(source.markdown, 'hex') !== item.contentDigest) {
    throw new Error('Agent definition changed while loading its preview. Refresh the list.')
  }
  return source.markdown
}
