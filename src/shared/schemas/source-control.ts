import { Schema, SchemaCheck } from '@shared/schema'
import { SOURCE_CONTROL_PROVIDER_IDS } from '@shared/types/change-request'
import {
  CHANGE_REQUEST_OPEN_DESTINATIONS,
  SOURCE_CONTROL_HOST_CHOICES,
  SOURCE_CONTROL_PROJECT_DECLARATION_DECISIONS,
} from '@shared/types/source-control'

const MAX_HOST_LENGTH = 512
const MAX_PATH_LENGTH = 4096
const MAX_DECLARED_HOSTS = 100

const providerSchema = Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS)
const hostChoiceSchema = Schema.Literals(SOURCE_CONTROL_HOST_CHOICES)
const hostSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_HOST_LENGTH)),
)
const projectPathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_PATH_LENGTH)),
)

/** Runtime contract for `source-control:configure` and the agent's `configure` action. */
export const sourceControlConfigureRequestSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('set-host-provider'),
    host: hostSchema,
    provider: Schema.NullOr(hostChoiceSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('declare-project-host'),
    projectPath: projectPathSchema,
    workingPath: Schema.optionalKey(projectPathSchema),
    host: hostSchema,
    provider: Schema.NullOr(providerSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('decide-project-declaration'),
    projectPath: projectPathSchema,
    decision: Schema.Literals(SOURCE_CONTROL_PROJECT_DECLARATION_DECISIONS),
    hosts: Schema.Record(hostSchema, providerSchema).pipe(
      Schema.check(
        Schema.makeFilter((hosts) => Object.keys(hosts).length <= MAX_DECLARED_HOSTS, {
          message: 'Too many declared hosts.',
        }),
      ),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal('set-open-destination'),
    scope: Schema.Literals(['user', 'project-local', 'project-shared']),
    projectPath: Schema.optionalKey(projectPathSchema),
    workingPath: Schema.optionalKey(projectPathSchema),
    destination: Schema.NullOr(Schema.Literals(CHANGE_REQUEST_OPEN_DESTINATIONS)),
  }),
  Schema.Struct({
    kind: Schema.Literal('set-repository-account'),
    repository: Schema.String.pipe(
      Schema.check(SchemaCheck.minLength(1)),
      Schema.check(SchemaCheck.maxLength(MAX_HOST_LENGTH)),
    ),
    login: Schema.NullOr(
      Schema.String.pipe(
        Schema.check(SchemaCheck.minLength(1)),
        Schema.check(SchemaCheck.maxLength(MAX_HOST_LENGTH)),
      ),
    ),
  }),
])

const MAX_PATCH_ENTRIES = 100
const patchKeySchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_HOST_LENGTH)),
)

function patchRecord<V extends Schema.Top>(value: V) {
  return Schema.optionalKey(
    Schema.Record(patchKeySchema, Schema.NullOr(value)).pipe(
      Schema.check(
        Schema.makeFilter((record) => Object.keys(record).length <= MAX_PATCH_ENTRIES, {
          message: 'Too many source-control settings changes.',
        }),
      ),
    ),
  )
}

const destinationSchema = Schema.Literals(CHANGE_REQUEST_OPEN_DESTINATIONS)

/** Runtime contract for `source-control:patch-settings`, the Host's atomic settings write. */
export const sourceControlSettingsPatchSchema = Schema.Struct({
  changeRequestOpenDestination: Schema.optionalKey(Schema.NullOr(destinationSchema)),
  changeRequestOpenDestinationByProject: patchRecord(destinationSchema),
  sourceControlHostProviders: patchRecord(hostChoiceSchema),
  sourceControlDetectedHostProviders: patchRecord(providerSchema),
  sourceControlRepositoryAccounts: patchRecord(hostSchema),
  sourceControlChangeRequestRepositories: patchRecord(patchKeySchema),
  sourceControlProjectDeclarations: patchRecord(
    Schema.Struct({
      approved: Schema.Record(hostSchema, providerSchema),
      declined: Schema.Record(hostSchema, providerSchema),
    }),
  ),
})

const cliSchema = Schema.Literals(['gh', 'glab'])
const textSchema = Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_PATH_LENGTH)))

/** Runtime contract for a {@link SourceControlAttention} crossing the Host protocol. */
export const sourceControlAttentionSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('choose-provider'), host: hostSchema }),
  Schema.Struct({
    kind: Schema.Literal('approve-declaration'),
    projectPath: projectPathSchema,
    hosts: Schema.Record(hostSchema, providerSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('cli-missing'),
    provider: providerSchema,
    host: hostSchema,
    cli: cliSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('not-signed-in'),
    provider: providerSchema,
    host: hostSchema,
    cli: cliSchema,
    environmentTokenIgnored: Schema.Boolean,
    ignoredTokenVariables: Schema.Array(textSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('no-account-access'),
    provider: providerSchema,
    host: hostSchema,
    cli: cliSchema,
    repository: textSchema,
    accounts: Schema.Array(textSchema),
  }),
])
