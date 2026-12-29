import { match } from '@openwaggle/ts-match'
import { linkedIssueTargetSchema } from '@shared/schemas/linked-issue'
import type { SessionId } from '@shared/types/brand'
import type { IssueProjectRepository } from '@shared/types/issue-page'
import { sourceControlHostKey } from '@shared/types/source-control'
import { sourceControlHostName } from '@shared/utils/change-request-url'
import { isKnownIssueHost } from '@shared/utils/issue-url'
import * as Effect from 'effect/Effect'
import { resolveSourceControlRepository } from '../services/source-control/change-request-provider'
import {
  type IssuePageBackend,
  type IssuePageHost,
  type IssueWindowAnswer,
  listIssuesFromWindow,
  readIssueFromWindow,
  readIssueTemplatesFromWindow,
} from '../services/source-control/issue-page-api'
import {
  createIssueFromWindow,
  writeIssueFromWindow,
} from '../services/source-control/issue-page-write-api'
import { issueTrackerService } from '../services/source-control/issue-tracker-service-runtime'
import { connectedChangeRequestHosts } from '../services/source-control/source-control-hosts-list'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { changeRequestProjectPaths } from '../session-host/change-request-page-sources'
import { runHostEffect } from './host-effect-runner'
import {
  invalidHostUiInput,
  requireHostUiArgCount,
  TWO_ARGUMENTS,
} from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import { linkIssue } from './linked-issues'

export type IssuePageLazyChannel =
  | 'issue:read'
  | 'issues:list'
  | 'issues:write'
  | 'issues:create'
  | 'issues:templates'

const THREE_ARGUMENTS = 3
const OPTIONS_ARG_INDEX = 2

function answered<T>(read: () => Promise<IssueWindowAnswer<T>>) {
  return Effect.promise(read).pipe(
    Effect.flatMap((answer) =>
      answer.ok ? Effect.succeed(answer.value) : invalidHostUiInput(answer.invalid),
    ),
  )
}

function liveIssuePageBackend(knownHosts: readonly IssuePageHost[] | null = null) {
  const settingsAccess = sourceControlSettingsAccess()
  const backend: IssuePageBackend = {
    service: (run) => issueTrackerService().use(run),
    hosts: async () => {
      if (knownHosts !== null) return knownHosts
      const connected = await connectedChangeRequestHosts(settingsAccess)
      return connected.map((entry) => ({ tracker: entry.provider, host: entry.host }))
    },
    projects: async () => {
      const getPaths = changeRequestProjectPaths()
      if (getPaths === null) return []
      const paths = await getPaths()
      const resolved = await Promise.all(
        paths.map(async (projectPath) => {
          const found = await resolveSourceControlRepository(projectPath, settingsAccess).catch(
            () => null,
          )
          if (found === null) return null
          const repo: IssueProjectRepository = {
            projectPath,
            tracker: found.repository.provider,
            host: found.repository.host,
            repository: `${found.repository.owner}/${found.repository.repository}`,
            canCreate: true,
          }
          return repo
        }),
      )
      return resolved.filter((entry): entry is IssueProjectRepository => entry !== null)
    },
    trackerForHost: async (host) => {
      const settings = await settingsAccess.read()
      const key = sourceControlHostKey(host)
      const bare = sourceControlHostName(key)
      const chosen =
        settings.sourceControlHostProviders[bare] ?? settings.sourceControlHostProviders[key]
      if (chosen !== undefined) return chosen === 'unsupported' ? null : chosen
      const detected =
        settings.sourceControlDetectedHostProviders[bare] ??
        settings.sourceControlDetectedHostProviders[key]
      if (detected !== undefined) return detected
      return isKnownIssueHost(bare)
    },
    linkCreatedIssue: async (sessionId: SessionId, url: string) => {
      await runHostEffect(linkIssue(sessionId, { url }, 'person'))
    },
  }
  return backend
}

export function runIssuePageChannel(
  channel: IssuePageLazyChannel,
  args: readonly unknown[],
  hosts: readonly IssuePageHost[] | null = null,
) {
  const backend = liveIssuePageBackend(hosts)
  return match(channel)
    .with('issues:list', () =>
      requireHostUiArgCount(args, 1, TWO_ARGUMENTS).pipe(
        Effect.andThen(answered(() => listIssuesFromWindow(args[0], backend, args[1]))),
      ),
    )
    .with('issue:read', () =>
      requireHostUiArgCount(args, TWO_ARGUMENTS, THREE_ARGUMENTS).pipe(
        Effect.andThen(decodeSessionOperationArgument(linkedIssueTargetSchema, args[0])),
        Effect.flatMap((target) =>
          answered(() => readIssueFromWindow(target, args[1], backend, args[OPTIONS_ARG_INDEX])),
        ),
      ),
    )
    .with('issues:write', () =>
      requireHostUiArgCount(args, TWO_ARGUMENTS, TWO_ARGUMENTS).pipe(
        Effect.andThen(decodeSessionOperationArgument(linkedIssueTargetSchema, args[0])),
        Effect.flatMap((target) => answered(() => writeIssueFromWindow(target, args[1], backend))),
      ),
    )
    .with('issues:create', () =>
      requireHostUiArgCount(args, 1, 1).pipe(
        Effect.andThen(answered(() => createIssueFromWindow(args[0], backend))),
      ),
    )
    .with('issues:templates', () =>
      requireHostUiArgCount(args, 1, TWO_ARGUMENTS).pipe(
        Effect.andThen(answered(() => readIssueTemplatesFromWindow(args[0], backend, args[1]))),
      ),
    )
    .exhaustive()
}
