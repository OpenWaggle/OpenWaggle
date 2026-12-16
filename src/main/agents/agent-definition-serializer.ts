import type { AgentDefinitionDocument } from '@shared/types/agent-definition'
import { stringify } from 'yaml'
import { parseAgentDefinition } from './agent-definition-parser'
import { sha256 } from '../adapters/platform/hashing'

const FRONTMATTER_ORDER: readonly (keyof Omit<AgentDefinitionDocument, 'instructions'>)[] = [
  '$schema',
  'schemaVersion',
  'name',
  'description',
  'model',
  'reasoning',
  'tools',
  'skills',
  'mcpServers',
  'sessionCapabilities',
  'authorizationMode',
  'workspace',
  'import',
]

function frontmatter(definition: AgentDefinitionDocument) {
  const record: Record<string, unknown> = {}
  for (const key of FRONTMATTER_ORDER) {
    const value = definition[key]
    if (value !== undefined) record[key] = value
  }
  return record
}

export function agentDefinitionSemanticDigest(definition: Omit<AgentDefinitionDocument, 'import'>) {
  return sha256(JSON.stringify(definition), 'hex')
}

export function agentDefinitionDocumentDigest(markdown: string) {
  return sha256(markdown, 'hex')
}

export function serializeAgentDefinition(definition: AgentDefinitionDocument) {
  const markdown = `---\n${stringify(frontmatter(definition), { lineWidth: 0 }).trim()}\n---\n\n${definition.instructions.trim()}\n`
  parseAgentDefinition(markdown)
  return markdown
}
