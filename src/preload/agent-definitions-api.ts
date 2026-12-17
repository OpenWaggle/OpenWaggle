import { invoke } from './electron-transport'

/** Agent definitions: their sources, display, previews, and enablement. */
export const agentDefinitionsApi = {
  selectAgentDefinitionSource: invoke('agent-definitions:select-source'),
  manageAgentDefinitions: invoke('agent-definitions:manage'),
  discoverAgentDefinitionImports: invoke('agent-definitions:discover-imports'),
  listAgentDefinitionDisplay: invoke('agent-definitions:list-display'),
  getAgentDefinitionPreview: invoke('agent-definitions:get-preview'),
  setAgentDefinitionEnabled: invoke('agent-definitions:set-enabled'),
}
