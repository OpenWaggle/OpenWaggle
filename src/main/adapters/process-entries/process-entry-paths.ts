/**
 * Where each process entry in this folder runs from (ADR 0089). The main build emits every entry
 * beside the main bundle (scripts/vite/main-worker-entries.ts), whose one chunk holds this module,
 * so `__dirname` is that folder. Under the test tiers and the scripts run from source, `__dirname`
 * is this source folder, where each entry's TypeScript source sits under the same name
 * (src/main/test-support/child-script-sources.ts).
 * Each join names its file through a constant, so `check:main-bundle` finds every start
 * (scripts/main-bundle-dirname-joins.ts). The MCP package-runner probe's path is a module of its
 * own (mcp-package-runner-probe-path.ts), so the window's startup graph loads no MCP adapter.
 */
import path from 'node:path'
import { SESSION_EMBEDDING_FILE_NAME } from '../session-embedding-job'
import { SESSION_EXPORT_COPY_INSTALL_FILE_NAME } from '../session-export-copy-install-job'
import { SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME } from '../sqlite-wal-checkpoint-job'
import { WORKTREE_SPACE_WORKER_FILE_NAME } from '../worktree-space-worker-job'
import { AGENT_DEFINITION_CATALOG_READER_FILE_NAME } from '../../agents/agent-definition-catalog-reader-job'
import { AGENT_DEFINITION_MUTATION_FILE_NAME } from '../../agents/agent-definition-mutation-job'
import { CLI_SHIM_MUTATION_FILE_NAME } from '../../services/cli-shim-mutation-job'
import { PROFILE_CREDENTIAL_INSTALLER_FILE_NAME } from '../../session-host/profile-credential-installer-job'
import { PROFILE_CREDENTIAL_OWNED_FILE_NAME } from '../../session-host/profile-credential-owned-file-job'
import { ATTACHMENT_PARSER_WORKER_FILE_NAME } from '../../utils/attachment-parser-job'
import { HEIC_DECODE_WORKER_FILE_NAME } from '../../utils/heic-decode-job'
import { PINNED_DIRECTORY_CREATOR_FILE_NAME } from '../../utils/pinned-directory-creator-job'

export const processEntryPaths = {
  attachmentParserWorker: () => path.join(__dirname, ATTACHMENT_PARSER_WORKER_FILE_NAME),
  heicDecodeWorker: () => path.join(__dirname, HEIC_DECODE_WORKER_FILE_NAME),
  sqliteWalCheckpointWorker: () => path.join(__dirname, SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME),
  worktreeSpaceWorker: () => path.join(__dirname, WORKTREE_SPACE_WORKER_FILE_NAME),
  sessionEmbedding: () => path.join(__dirname, SESSION_EMBEDDING_FILE_NAME),
  sessionExportCopyInstall: () => path.join(__dirname, SESSION_EXPORT_COPY_INSTALL_FILE_NAME),
  pinnedDirectoryCreator: () => path.join(__dirname, PINNED_DIRECTORY_CREATOR_FILE_NAME),
  agentDefinitionCatalogReader: () =>
    path.join(__dirname, AGENT_DEFINITION_CATALOG_READER_FILE_NAME),
  agentDefinitionMutation: () => path.join(__dirname, AGENT_DEFINITION_MUTATION_FILE_NAME),
  cliShimMutation: () => path.join(__dirname, CLI_SHIM_MUTATION_FILE_NAME),
  profileCredentialInstaller: () => path.join(__dirname, PROFILE_CREDENTIAL_INSTALLER_FILE_NAME),
  profileCredentialOwnedFile: () => path.join(__dirname, PROFILE_CREDENTIAL_OWNED_FILE_NAME),
}
