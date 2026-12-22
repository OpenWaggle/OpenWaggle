import { scopedInvoke } from './electron-transport'

const mcp = scopedInvoke('mcp:')

export const mcpApi = {
  getMcpConfiguration: mcp('get-configuration'),
  setMcpServerEnabled: mcp('set-server-enabled'),
  setMcpServerExposure: mcp('set-server-exposure'),
  addMcpServer: mcp('add-server'),
  removeMcpServer: mcp('remove-server'),
  installMcpCatalogServer: mcp('install-catalog-server'),
  inspectMcpServer: mcp('inspect-server'),
  getMcpServerStatuses: mcp('get-server-statuses'),
  signInMcpServer: mcp('sign-in'),
  signOutMcpServer: mcp('sign-out'),
  getSessionMcpEnabled: mcp('get-session-enabled'),
  setSessionMcpEnabled: mcp('set-session-enabled'),
  previewMcpImports: mcp('preview-imports'),
  applyMcpImports: mcp('apply-imports'),
  searchMcpRegistry: mcp('search-registry'),
  getMcpRegistryServer: mcp('get-registry-server'),
  installMcpRegistryServer: mcp('install-registry-server'),
  listMcpSecrets: mcp('list-secrets'),
  setMcpSecret: mcp('set-secret'),
  removeMcpSecret: mcp('remove-secret'),
  readMcpResource: mcp('read-resource'),
  registerMcpAppFrame: mcp('register-app-frame'),
  unregisterMcpAppFrame: mcp('unregister-app-frame'),
  listMcpAppCatalog: mcp('list-app-catalog'),
  callMcpAppTool: mcp('call-app-tool'),
}
