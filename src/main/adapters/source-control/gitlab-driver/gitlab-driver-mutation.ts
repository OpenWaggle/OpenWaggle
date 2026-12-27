import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { JsonValue } from '@shared/types/json'
import type { GitlabApi, GitlabRestCall } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { gitlabMessages } from './gitlab-api-text'
import { ok, onRequest } from './gitlab-driver-context'
import { fullPathOf } from './gitlab-driver-schemas'

/*
 * Writes: one REST call or one GraphQL mutation each, sent once and never repeated (ADR 0098).
 * A mutation's own `errors` list is GitLab refusing it; a lost answer leaves the outcome unknown,
 * which the client's failure already says.
 */

const IgnoredBody = Schema.Unknown

const PayloadSchema = Schema.NullOr(Schema.Struct({ errors: Schema.Array(Schema.String) }))

/** A REST write on one request; a 404 names the request. */
export async function restWrite(api: GitlabApi, target: ChangeRequestTarget, call: GitlabRestCall) {
  const reply = onRequest(target, await api.rest(call, IgnoredBody))
  return reply.ok ? ok(null) : reply
}

/**
 * One mutation field with its input. `accepts` lets a refusal that leaves the wanted state count
 * as done, such as adding an award the person already gave.
 */
export async function mutate(
  api: GitlabApi,
  field: string,
  inputType: string,
  input: Readonly<Record<string, JsonValue>>,
  accepts: (error: string) => boolean = () => false,
) {
  const reply = await api.graphql(
    {
      query: `mutation Write($input: ${inputType}!) { ${field}(input: $input) { errors } }`,
      variables: { input },
      schema: Schema.Struct({ [field]: PayloadSchema }),
    },
    true,
  )
  if (!reply.ok) return reply
  const errors = (reply.value[field]?.errors ?? []).filter((error) => !accepts(error))
  return errors.length === 0
    ? ok(null)
    : gitlabFailure('rejected', `GitLab refused the change: ${gitlabMessages(errors).join(' ')}`)
}

/** The `projectPath` and `iid` every merge request mutation takes. */
export function requestInput(target: ChangeRequestTarget) {
  return { projectPath: fullPathOf(target.repository), iid: String(target.number) }
}
