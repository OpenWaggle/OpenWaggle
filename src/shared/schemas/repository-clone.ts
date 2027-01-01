import { Schema, SchemaCheck } from '@shared/schema'
import {
  SOURCE_CONTROL_PROVIDER_IDS,
  type SourceControlProviderId,
  type SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import { isSourceControlHostName, sourceControlHostKey } from '@shared/types/source-control'

const MAX_PATH_LENGTH = 4096
const MAX_FOLDER_NAME_LENGTH = 255
const MAX_IDENTIFIER_LENGTH = 512
const MAX_OPERATION_ID_LENGTH = 128
const MAX_URL_LENGTH = 2048
const MAX_QUERY_LENGTH = 256
const MAX_REPOSITORY_LIST_LIMIT = 100
const MAX_CONTROL_CODE = 0x1f
const DEL_CONTROL_CODE = 0x7f
const FORBIDDEN_SEGMENT_CHAR = /[\s@?#\\]/u

function hasControlCharacter(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= MAX_CONTROL_CODE || code === DEL_CONTROL_CODE) return true
  }
  return false
}

/** Whether `segment` is one safe repository/owner path segment (no slashes, traversal, or URL delimiters). */
export function isValidClonePathSegment(segment: string) {
  if (segment.length === 0 || segment === '.' || segment === '..') return false
  if (segment.includes('/') || FORBIDDEN_SEGMENT_CHAR.test(segment)) return false
  return !hasControlCharacter(segment)
}

/** Validates owner segments: single segment for GitHub/TanStack Source, slash-separated segments for GitLab. */
function isValidCloneOwner(provider: SourceControlProviderId, owner: string) {
  if (provider !== 'gitlab') return isValidClonePathSegment(owner)
  if (owner.length === 0 || owner.startsWith('/') || owner.endsWith('/')) return false
  return owner.split('/').every(isValidClonePathSegment)
}

/** Validates and normalizes a clone repository identity, or returns null when host or segments are unsafe. */
export function normalizeCloneRepositoryIdentity(repository: SourceControlRepositoryIdentity) {
  const host = sourceControlHostKey(repository.host)
  if (!isSourceControlHostName(host)) return null
  if (!isValidCloneOwner(repository.provider, repository.owner)) return null
  if (!isValidClonePathSegment(repository.repository)) return null
  const normalized: SourceControlRepositoryIdentity = {
    provider: repository.provider,
    host,
    owner: repository.owner,
    repository: repository.repository,
  }
  return normalized
}

const boundedText = (maxLength: number) =>
  Schema.String.pipe(Schema.check(SchemaCheck.maxLength(maxLength)))

const nonEmptyBoundedText = (maxLength: number) =>
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(maxLength)),
  )

const repositoryIdentitySchema = Schema.Struct({
  provider: Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS),
  host: nonEmptyBoundedText(MAX_IDENTIFIER_LENGTH),
  owner: nonEmptyBoundedText(MAX_IDENTIFIER_LENGTH),
  repository: nonEmptyBoundedText(MAX_IDENTIFIER_LENGTH),
}).pipe(
  Schema.check(
    Schema.makeFilter((repository) => normalizeCloneRepositoryIdentity(repository) !== null, {
      message: 'Expected a valid source control host, owner, and repository name.',
    }),
  ),
)

const destinationFields = {
  parentDirectory: boundedText(MAX_PATH_LENGTH),
  folderName: boundedText(MAX_FOLDER_NAME_LENGTH),
  repository: repositoryIdentitySchema,
}

const backgroundCloneTargetSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('host'),
    repository: repositoryIdentitySchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('url'),
    url: nonEmptyBoundedText(MAX_URL_LENGTH),
  }),
])

export const repositoryCloneOperationSchema = Schema.Union([
  Schema.Struct({
    action: Schema.Literal('inspect'),
    ...destinationFields,
  }),
  Schema.Struct({
    action: Schema.Literal('clone'),
    operationId: nonEmptyBoundedText(MAX_OPERATION_ID_LENGTH),
    ...destinationFields,
  }),
  Schema.Struct({
    action: Schema.Literal('clone-and-work-on'),
    operationId: nonEmptyBoundedText(MAX_OPERATION_ID_LENGTH),
    url: nonEmptyBoundedText(MAX_URL_LENGTH),
    ...destinationFields,
  }),
  Schema.Struct({
    action: Schema.Literal('cancel'),
    operationId: nonEmptyBoundedText(MAX_OPERATION_ID_LENGTH),
  }),
  Schema.Struct({
    action: Schema.Literal('list-hosts'),
  }),
  Schema.Struct({
    action: Schema.Literal('list-repositories'),
    provider: Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS),
    host: nonEmptyBoundedText(MAX_IDENTIFIER_LENGTH),
    query: Schema.optionalKey(boundedText(MAX_QUERY_LENGTH)),
    limit: Schema.optionalKey(
      Schema.Number.pipe(
        Schema.check(SchemaCheck.int()),
        Schema.check(SchemaCheck.between(1, MAX_REPOSITORY_LIST_LIMIT)),
      ),
    ),
  }),
  Schema.Struct({
    action: Schema.Literal('inspect-url'),
    url: boundedText(MAX_URL_LENGTH),
    parentDirectory: Schema.optionalKey(boundedText(MAX_PATH_LENGTH)),
    folderName: Schema.optionalKey(boundedText(MAX_FOLDER_NAME_LENGTH)),
  }),
  Schema.Struct({
    action: Schema.Literal('start-clone'),
    cloneId: Schema.optionalKey(nonEmptyBoundedText(MAX_OPERATION_ID_LENGTH)),
    target: backgroundCloneTargetSchema,
    parentDirectory: boundedText(MAX_PATH_LENGTH),
    folderName: boundedText(MAX_FOLDER_NAME_LENGTH),
  }),
  Schema.Struct({
    action: Schema.Literal('list-active'),
  }),
  Schema.Struct({
    action: Schema.Literal('retry'),
    cloneId: nonEmptyBoundedText(MAX_OPERATION_ID_LENGTH),
  }),
  Schema.Struct({
    action: Schema.Literal('dismiss'),
    cloneId: nonEmptyBoundedText(MAX_OPERATION_ID_LENGTH),
  }),
])
