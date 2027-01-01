import { Schema } from '@shared/schema'
import { SOURCE_CONTROL_PROVIDER_IDS } from '@shared/types/change-request'
import type {
  RepositoryCloneErrorCode,
  RepositoryCloneProgressPhase,
} from '@shared/types/repository-clone'

const REPOSITORY_CLONE_PROGRESS_PHASES = [
  'starting',
  'counting',
  'compressing',
  'receiving',
  'resolving',
  'checking-out',
  'done',
  'failed',
  'cancelled',
] as const satisfies readonly RepositoryCloneProgressPhase[]

const REPOSITORY_CLONE_ERROR_CODES = [
  'signed-out',
  'no-access',
  'folder-exists',
  'network',
  'cancelled',
  'invalid-destination',
  'unknown',
] as const satisfies readonly RepositoryCloneErrorCode[]

const backgroundCloneSnapshotSchema = Schema.Struct({
  cloneId: Schema.String,
  displayName: Schema.String,
  remoteUrl: Schema.String,
  destinationPath: Schema.String,
  parentDirectory: Schema.String,
  folderName: Schema.String,
  repository: Schema.NullOr(
    Schema.Struct({
      provider: Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS),
      host: Schema.String,
      owner: Schema.String,
      repository: Schema.String,
    }),
  ),
  phase: Schema.Literals(REPOSITORY_CLONE_PROGRESS_PHASES),
  percent: Schema.NullOr(Schema.Number),
  message: Schema.String,
  stalled: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  errorCode: Schema.NullOr(Schema.Literals(REPOSITORY_CLONE_ERROR_CODES)),
  projectPath: Schema.NullOr(Schema.String),
  startedAt: Schema.Number,
  endedAt: Schema.NullOr(Schema.Number),
  sequence: Schema.Number,
})

export const repositoryCloneProgressEventSchema = Schema.Struct({
  kind: Schema.Literal('repository-clone-progress'),
  progress: Schema.Struct({
    operationId: Schema.String,
    phase: Schema.Literals(REPOSITORY_CLONE_PROGRESS_PHASES),
    percent: Schema.NullOr(Schema.Number),
    message: Schema.String,
    snapshot: Schema.optionalKey(backgroundCloneSnapshotSchema),
  }),
})
