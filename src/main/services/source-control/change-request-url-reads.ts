import { match } from '@openwaggle/ts-match'
import type {
  ChangeRequestFailure,
  ChangeRequestFailureCode,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestSectionName,
  ChangeRequestSectionRead,
  LinkedChangeRequestIdentity,
  LinkedChangeRequestTarget,
} from '@shared/types/linked-change-request'
import type { SourceControlAttention } from '@shared/types/source-control'
import { parseChangeRequestUrl } from '@shared/utils/change-request-url'
import type { PullRequestToolBackend } from '../../adapters/pi/pull-request-tools/pull-request-tool-context'
import { createLogger } from '../../logger'
import type { ChangeRequestService } from './change-request-service'
import {
  type SourceControlSettingsAccess,
  settingsGitHubHostTest,
} from './source-control-settings-access'

/*
 * A window's reads of one change request named by its URL: its checks and its conversation, for
 * the Change request inspector and the Session Summary (issue #702). They go through the one
 * change-request service, so they share its cache and the host's rate-limit budget with the
 * agent's tools and the watches. A request's host is GitHub's only when the person's Settings say
 * so, as for a link the person makes. It loads with the pull request tools' module
 * (pull-request-tools-module-file.ts) on the first read; the Host passes its live services in.
 */

/** The Host's change-request service and source-control Settings, as the tools have them. */
export interface ChangeRequestUrlReadBackend {
  readonly service: PullRequestToolBackend['service']
  readonly access: () => SourceControlSettingsAccess
}

const logger = createLogger('change-request-url-reads')

function failure(
  code: ChangeRequestFailureCode,
  message: string,
  attention?: SourceControlAttention,
) {
  const value: ChangeRequestFailure = {
    ok: false,
    code,
    message,
    ...(attention === undefined ? {} : { attention }),
  }
  return value
}

/** The parts of a parsed request URL, or null when one is missing. */
function namedRequest(identity: LinkedChangeRequestIdentity | null) {
  if (!identity) return null
  const { host, owner, repository, number } = identity
  if (host === null || owner === null || repository === null || number === null) return null
  return { provider: identity.provider, host, owner, repository, number }
}

/** The request a URL names on a host OpenWaggle has a driver for, or why it cannot be read. */
async function requestTarget(
  target: LinkedChangeRequestTarget,
  access: ChangeRequestUrlReadBackend['access'],
) {
  const isGitHubHost = settingsGitHubHostTest(await access().read())
  const named = namedRequest(parseChangeRequestUrl(target.url, isGitHubHost))
  if (named === null) {
    return failure('invalid-target', 'This is not the web address of a pull or merge request.')
  }
  const { provider, host, owner, repository, number } = named
  if (provider === null) {
    return failure(
      'unsupported',
      `OpenWaggle does not know whether ${host} runs GitHub. Choose its provider in Settings > Connections > Source control.`,
      { kind: 'choose-provider', host },
    )
  }
  if (provider === 'tanstack-source') {
    return failure('unsupported', 'OpenWaggle cannot read TanStack Source requests yet.')
  }
  const request: ChangeRequestTarget = {
    repository: { provider, host, owner, repository },
    number,
  }
  return request
}

/** Runs one service read of the request a URL names; nothing it does throws to the window. */
async function readByUrl<T>(
  target: LinkedChangeRequestTarget,
  backend: ChangeRequestUrlReadBackend,
  read: (
    service: ChangeRequestService,
    request: ChangeRequestTarget,
  ) => Promise<ChangeRequestOutcome<T>>,
) {
  try {
    const request = await requestTarget(target, backend.access)
    if ('ok' in request) return request
    const outcome: ChangeRequestOutcome<T> = await backend
      .service()
      .use((service) => read(service, request))
    return outcome
  } catch (error) {
    logger.warn('Could not read a change request for the window', { cause: String(error) })
    return failure('unknown', 'OpenWaggle could not read this change request.')
  }
}

/**
 * One section of the request a URL names, as the driver read it: its checks on the head (each
 * check's state, URL, required flag and times) or its conversation, review threads and timeline.
 * Neither pages; `truncated` says the host holds more than was read.
 */
export async function readChangeRequestSectionByUrl(
  target: LinkedChangeRequestTarget,
  section: ChangeRequestSectionName,
  backend: ChangeRequestUrlReadBackend,
) {
  return match(section)
    .with('checks', async (name) => {
      const read: ChangeRequestSectionRead = {
        section: name,
        outcome: await readByUrl(target, backend, (service, request) => service.checks(request)),
      }
      return read
    })
    .with('conversation', async (name) => {
      const read: ChangeRequestSectionRead = {
        section: name,
        outcome: await readByUrl(target, backend, (service, request) => service.activity(request)),
      }
      return read
    })
    .exhaustive()
}
