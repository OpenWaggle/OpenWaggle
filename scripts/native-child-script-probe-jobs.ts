import {
  SESSION_EXPORT_COPY_INSTALL_FILE_NAME,
  type SessionExportCopyInstallJob,
} from '../src/main/adapters/session-export-copy-install-job'
import {
  AGENT_DEFINITION_CATALOG_READER_FILE_NAME,
  type AgentDefinitionCatalogReaderJob,
} from '../src/main/agents/agent-definition-catalog-reader-job'
import {
  AGENT_DEFINITION_MUTATION_FILE_NAME,
  type AgentDefinitionMutationJob,
} from '../src/main/agents/agent-definition-mutation-job'
import {
  CLI_SHIM_MUTATION_FILE_NAME,
  type CliShimMutationJob,
} from '../src/main/services/cli-shim-mutation-job'
import {
  PROFILE_CREDENTIAL_INSTALLER_FILE_NAME,
  type ProfileCredentialInstallerJob,
} from '../src/main/session-host/profile-credential-installer-job'
import {
  type OwnedFileJob,
  PROFILE_CREDENTIAL_OWNED_FILE_NAME,
} from '../src/main/session-host/profile-credential-owned-file-job'
import {
  PINNED_DIRECTORY_CREATOR_FILE_NAME,
  type PinnedDirectoryCreatorJob,
} from '../src/main/utils/pinned-directory-creator-job'

/** A `dev:ino` no directory has. */
const UNBOUND = 'unbound'

/**
 * The job the packaged probe (scripts/native-child-script-probe.ts) starts each bound helper
 * (`BOUND_CHILD_SCRIPT_ENTRIES`) with, by the file it is emitted to: bound to a directory that is
 * not its working directory, so the helper must start, read the job and refuse before it touches
 * anything.
 */
export const UNBOUND_JOBS: ReadonlyMap<string, object> = new Map<string, object>([
  [
    PINNED_DIRECTORY_CREATOR_FILE_NAME,
    {
      expectedDirectory: UNBOUND,
      mode: 0o700,
      component: 'probe',
    } satisfies PinnedDirectoryCreatorJob,
  ],
  [
    AGENT_DEFINITION_CATALOG_READER_FILE_NAME,
    { expectedIdentity: UNBOUND } satisfies AgentDefinitionCatalogReaderJob,
  ],
  [
    AGENT_DEFINITION_MUTATION_FILE_NAME,
    {
      mode: 'delete',
      destination: 'probe.md',
      pending: '.probe.pending',
      displaced: '.probe.displaced',
      expectedDirectory: UNBOUND,
      expectedIdentity: 'missing',
      expectedDigest: 'missing',
      sourceDigest: 'none',
      faultInjection: 'none',
    } satisfies AgentDefinitionMutationJob,
  ],
  [
    CLI_SHIM_MUTATION_FILE_NAME,
    {
      mode: 'remove',
      target: 'probe',
      pendingName: '.probe.pending',
      expectedDirectory: UNBOUND,
      expectedIdentity: 'missing',
      expectedDigest: 'missing',
    } satisfies CliShimMutationJob,
  ],
  [
    PROFILE_CREDENTIAL_INSTALLER_FILE_NAME,
    {
      mode: 'remove',
      target: 'probe.credential',
      pending: '.probe.pending',
      displaced: '.probe.displaced',
      expectedDirectory: UNBOUND,
      expectedIdentity: 'missing',
      expectedDigest: 'missing',
    } satisfies ProfileCredentialInstallerJob,
  ],
  [
    PROFILE_CREDENTIAL_OWNED_FILE_NAME,
    {
      operation: 'list',
      name: 'unused',
      expectedDirectory: UNBOUND,
      prefix: '',
      suffix: '',
      expectedIdentity: 'missing',
      displaced: 'unused',
    } satisfies OwnedFileJob,
  ],
  [
    SESSION_EXPORT_COPY_INSTALL_FILE_NAME,
    {
      pendingName: '.probe.pending',
      destinationName: 'probe.export',
      expectedDirectory: UNBOUND,
      expectedDigest: 'missing',
      mode: 'create',
    } satisfies SessionExportCopyInstallJob,
  ],
])

/**
 * The bound helper entries the probe starts. This file loads no build tooling, since the probe is
 * bundled to run inside the packaged app; a unit test holds the list to `BOUND_CHILD_SCRIPT_ENTRIES`.
 */
export const BOUND_ENTRY_PROBE_FILES = [...UNBOUND_JOBS.keys()]
