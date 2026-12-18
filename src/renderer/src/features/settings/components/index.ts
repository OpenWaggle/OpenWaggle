export { AppSettingsView } from './AppSettingsView'
// The Sidebar pages that were Settings tabs (ADR 0091). The page route loads them with `lazy()`.
export { AgentsSettingsSection } from './sections/AgentsSettingsSection'
export { ArchivedSection } from './sections/ArchivedSection'
export { ExtensionsSection } from './sections/ExtensionsSection'
export { McpSection } from './sections/McpSection'
export { MemorySection } from './sections/MemorySection'
export { WaggleSection } from './sections/WaggleSection'
// The provider rows the first-run dialog reuses. Only lazy code may import this index: the
// first load importing it would carry the Settings view and these rows into every launch.
export { KeyEditor } from './sections/connections/KeyEditor'
export { OAuthProviderRow } from './sections/connections/OAuthProviderRow'
export { MCP_IMPORT_SOURCE_LABELS } from '../lib/mcp-server-model'
