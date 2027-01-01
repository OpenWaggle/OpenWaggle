import { Schema, SchemaCheck } from '@shared/schema'
import { SOURCE_CONTROL_PROVIDER_IDS } from '@shared/types/change-request'
import {
  REPOSITORY_OWNER_KINDS,
  REPOSITORY_PUBLISH_VISIBILITIES,
} from '@shared/types/repository-publish'
import { isSourceControlHostName, sourceControlHostKey } from '@shared/types/source-control'
import { isValidPublishOwner } from '@shared/utils/repository-publish-name'

const MAX_PATH_LENGTH = 4096
const MAX_HOST_LENGTH = 512
const MAX_OWNER_LENGTH = 512
const MAX_REPO_NAME_LENGTH = 100
const MAX_DESCRIPTION_LENGTH = 500

const nonEmptyBoundedText = (maxLength: number) =>
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(maxLength)),
  )

const boundedText = (maxLength: number) =>
  Schema.String.pipe(Schema.check(SchemaCheck.maxLength(maxLength)))

export const repositoryPublishRequestSchema = Schema.Struct({
  projectPath: nonEmptyBoundedText(MAX_PATH_LENGTH),
  provider: Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS),
  host: nonEmptyBoundedText(MAX_HOST_LENGTH),
  owner: nonEmptyBoundedText(MAX_OWNER_LENGTH),
  ownerKind: Schema.Literals(REPOSITORY_OWNER_KINDS),
  namespaceId: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.positive())),
  ),
  name: nonEmptyBoundedText(MAX_REPO_NAME_LENGTH),
  visibility: Schema.Literals(REPOSITORY_PUBLISH_VISIBILITIES),
  description: Schema.optionalKey(boundedText(MAX_DESCRIPTION_LENGTH)),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (request) =>
        isSourceControlHostName(sourceControlHostKey(request.host)) &&
        isValidPublishOwner(request.provider, request.owner),
      { message: 'Expected a valid source control host and repository owner.' },
    ),
  ),
)

const repositoryPublishExpectedSchema = Schema.Struct({
  remoteName: nonEmptyBoundedText(MAX_HOST_LENGTH),
  branch: nonEmptyBoundedText(MAX_PATH_LENGTH),
  owner: nonEmptyBoundedText(MAX_OWNER_LENGTH),
  upstream: Schema.NullOr(nonEmptyBoundedText(MAX_PATH_LENGTH)),
})

export const repositoryPublishHostOperationSchema = Schema.Union([
  Schema.Struct({
    action: Schema.Literal('inspect'),
    projectPath: nonEmptyBoundedText(MAX_PATH_LENGTH),
    includeOwners: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    action: Schema.Literal('prepare'),
    request: repositoryPublishRequestSchema,
  }),
  Schema.Struct({
    action: Schema.Literal('confirm'),
    request: repositoryPublishRequestSchema,
    expected: repositoryPublishExpectedSchema,
  }),
])
