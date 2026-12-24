import { fromPartial } from '@total-typescript/shoehorn'
import * as Layer from 'effect/Layer'
import { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import { SessionOutputRetryRepository } from '../../ports/session-output-retry-repository'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import { SessionRepository } from '../../ports/session-repository'
import { SessionResourceRepository } from '../../ports/session-resource-repository'

/**
 * The Session store the Session Host's Git operations reach for Session-owned work, with nothing
 * in it: Git work no Session owns never calls it.
 */
export function unusedGitSessionStore() {
  return Layer.mergeAll(
    Layer.succeed(SessionProjectionRepository, fromPartial({})),
    Layer.succeed(SessionRepository, fromPartial({})),
    Layer.succeed(SessionOutputRetryRepository, fromPartial({})),
    Layer.succeed(SessionResourceRepository, fromPartial({})),
    Layer.succeed(LinkedChangeRequestRepository, fromPartial({})),
  )
}
