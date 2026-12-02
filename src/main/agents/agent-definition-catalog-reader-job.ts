/**
 * The bound Agent definition catalog reader's contract (agent-definition-catalog-reader-entry.ts):
 * the job agent-definition-bound-catalog-reader.ts hands it and the limits it reads within.
 */
import { hasStringFields } from '../child-script-job.ts'

/** The file the main build emits the reader entry to, beside the main bundle. */
export const AGENT_DEFINITION_CATALOG_READER_FILE_NAME = 'agent-definition-catalog-reader-entry.js'

export const MAX_DEFINITION_FILES = 1_000
export const MAX_DEFINITION_BYTES = 64 * 1024

export interface AgentDefinitionCatalogReaderJob {
  /** `dev:ino` of the catalog directory, the reader's working directory. */
  readonly expectedIdentity: string
}

export function isAgentDefinitionCatalogReaderJob(
  value: unknown,
): value is AgentDefinitionCatalogReaderJob {
  return hasStringFields(value, ['expectedIdentity'])
}
