import type { AgentDefinitionScope } from '@shared/types/agent-definition'
import { isAgentDefinitionName } from './agent-definition-name'
import { platformPath } from '../platform/platform-services'
import { homeDirectory } from '../adapters/platform/platform-info'

/** The folder of a scope; the user scope needs no project (the first-run dialog has none). */
export function agentDefinitionDirectory(input: {
  readonly scope: AgentDefinitionScope
  readonly projectPath?: string
  readonly userHome?: string
}) {
  const path = platformPath()
  if (input.scope === 'user') {
    return path.join(input.userHome ?? homeDirectory(), '.openwaggle', 'agents')
  }
  if (!input.projectPath) {
    throw new Error(`The ${input.scope} Agent definition scope needs a project.`)
  }
  if (input.scope === 'project') return path.join(input.projectPath, '.openwaggle', 'agents')
  return path.join(input.projectPath, '.agents', 'agents')
}

export function agentDefinitionPath(input: {
  readonly scope: AgentDefinitionScope
  readonly projectPath?: string
  readonly name: string
  readonly userHome?: string
}) {
  const path = platformPath()
  if (!isAgentDefinitionName(input.name)) {
    throw new Error(`Invalid Agent definition name: ${JSON.stringify(input.name)}.`)
  }
  return path.join(agentDefinitionDirectory(input), `${input.name}.md`)
}
