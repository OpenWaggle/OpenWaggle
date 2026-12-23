import { scopedInvoke } from './electron-transport'

const agentDefinitions = scopedInvoke('agent-definitions:')

/** Agent definitions: their sources, display, previews, and enablement. */
export const agentDefinitionsApi = {
  selectAgentDefinitionSource: agentDefinitions('select-source'),
  manageAgentDefinitions: agentDefinitions('manage'),
  discoverAgentDefinitionImports: agentDefinitions('discover-imports'),
  listAgentDefinitionDisplay: agentDefinitions('list-display'),
  getAgentDefinitionPreview: agentDefinitions('get-preview'),
  setAgentDefinitionEnabled: agentDefinitions('set-enabled'),
}
